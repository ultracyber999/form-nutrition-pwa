import type { CanonicalWorkoutSession } from '@form/contracts';
import { canonicalIdentityKey, canonicalSegmentSemanticsKey } from './canonicalTraining';
import { eligibleExerciseObservations } from './adaptiveTraining';

// Deload proposal engine — Milestone 4.
// Research-informed heuristics (Bell 2023 Delphi, Coleman 2024, Bell 2026): a deload
// reduces training volume substantially while preserving moderate intensity — complete
// cessation is NOT universally preferable. Exact percentages are configurable
// engineering policy, not scientifically validated constants.

export type DeloadPolicy = {
  version: 'deload-v1';
  volumeReductionPct: number;   // sets reduction, default 40%
  intensityRetentionPct: number; // load retention, default 90%
  durationDays: number;          // default 7
  roundingIncrementKg: number;   // equipment-aware rounding fallback
};

export const defaultDeloadPolicy: DeloadPolicy = {
  version: 'deload-v1',
  volumeReductionPct: 40,
  intensityRetentionPct: 90,
  durationDays: 7,
  roundingIncrementKg: 2.5
};

export type DeloadProposalExercise = {
  groupKey: string;
  referenceLoadKg: number;
  referenceSetsPerSession: number;
  proposedLoadKg: number;
  proposedSetsPerSession: number;
  roundingAppliedKg: number;
  referenceRepsAtLoad: number | null;
};

export type DeloadProposal = {
  policyVersion: 'deload-v1';
  exercises: DeloadProposalExercise[];
  durationDays: number;
  status: 'draft';
  rationale: string[];
  evidenceDates: string[];
};

function roundToIncrement(value: number, increment: number): number {
  return Math.round(value / increment) * increment;
}

// Proposal generation is deterministic and purely advisory: it never mutates any
// plan. Confirmation, scheduling and lifecycle transitions are separate operations
// requiring explicit owner confirmation.
export function generateDeloadProposal(
  sessions: CanonicalWorkoutSession[],
  input: { referenceDate: string; policy?: DeloadPolicy; equipmentIncrementsKg?: Record<string, number> }
): DeloadProposal {
  const policy = input.policy ?? defaultDeloadPolicy;
  const { observations } = eligibleExerciseObservations(sessions, input.referenceDate);
  const recentCutoff = observations.map((row) => row.date).sort().at(-1) ?? input.referenceDate;
  const byGroup = new Map<string, typeof observations>();
  for (const row of observations) byGroup.set(row.groupKey, [...(byGroup.get(row.groupKey) ?? []), row]);
  const exercises: DeloadProposalExercise[] = [];
  const evidence = new Set<string>();
  for (const [groupKey, rows] of byGroup) {
    const recent = rows.filter((row) => row.date >= addDaysSimple(recentCutoff, -13));
    if (!recent.length) continue;
    const best = [...recent].sort((a, b) => b.loadKg - a.loadKg || b.reps - a.reps)[0];
    if (!best) continue;
    // AT-08: no prescribed-program entity exists in the architecture. Reference set counts
    // are derived from actual observed working-set counts (median across recent sessions)
    // and labeled as provisional estimates — never represented as the owner's program.
    const setCounts: number[] = [];
    for (const session of sessions) {
      if (!recent.some((row) => row.sessionId === session.id)) continue;
      for (const exercise of session.exercises) {
        const workingSets = exercise.sets.filter((set) => set.kind === 'working' && set.status === 'complete').length;
        // attribute the count to this group only when the exercise participates in it
        const participates = exercise.sets.some((set) => set.segments.some((seg) => {
          const key = canonicalIdentityKey(exercise);
          const semKey = canonicalSegmentSemanticsKey(seg);
          return semKey !== null && `${key}|${semKey}` === groupKey;
        }));
        if (participates && workingSets > 0) setCounts.push(workingSets);
      }
    }
    const sortedCounts = [...setCounts].sort((a, b) => a - b);
    const medianCount = sortedCounts.length ? sortedCounts[Math.floor(sortedCounts.length / 2)] : undefined;
    const referenceSets = medianCount ?? 3;
    const increment = input.equipmentIncrementsKg?.[groupKey] ?? policy.roundingIncrementKg;
    const rawLoad = best.loadKg * (policy.intensityRetentionPct / 100);
    const proposedLoad = roundToIncrement(rawLoad, increment);
    const proposedSets = Math.max(1, Math.round(referenceSets * (1 - policy.volumeReductionPct / 100)));
    for (const row of recent) evidence.add(row.date);
    // Frozen baseline: best exact reps at the reference load across all eligible
    // observations — the post-deload comparison anchor. Never estimated.
    const atReferenceLoad = rows.filter((row) => row.loadKg === best.loadKg);
    const bestRepsAtLoad = atReferenceLoad.length ? Math.max(...atReferenceLoad.map((row) => row.reps)) : null;
    exercises.push({
      groupKey,
      referenceLoadKg: best.loadKg,
      referenceRepsAtLoad: bestRepsAtLoad,
      referenceSetsPerSession: referenceSets,
      proposedLoadKg: proposedLoad,
      proposedSetsPerSession: proposedSets,
      roundingAppliedKg: proposedLoad - rawLoad
    });
  }
  return {
    policyVersion: 'deload-v1',
    exercises: exercises.sort((a, b) => a.groupKey.localeCompare(b.groupKey)),
    durationDays: policy.durationDays,
    status: 'draft',
    rationale: [
      `volume reduced ${policy.volumeReductionPct}% with intensity retained at ${policy.intensityRetentionPct}% — reduced training preferred over complete cessation`,
      'research-informed engineering heuristic; exact percentages are configurable policy, not validated scientific constants',
      'provisional-estimate: no configured training program exists — references derive from recent observed practice, not from a prescribed program'
    ],
    evidenceDates: [...evidence].sort()
  };
}

function addDaysSimple(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Lifecycle state machine: every transition is explicit, validated and recorded.
export type DeloadLifecycleState = 'draft' | 'confirmed' | 'active' | 'completed' | 'cancelled';
export type DeloadLifecycleEvent = {
  transition: 'confirm' | 'activate' | 'complete' | 'cancel' | 'modify';
  from: DeloadLifecycleState;
  to: DeloadLifecycleState;
  at: string;
  actor: 'owner';
};

const legalTransitions: Record<string, DeloadLifecycleState> = {
  'draft:confirm': 'confirmed',
  'confirmed:activate': 'active',
  'active:complete': 'completed',
  'draft:cancel': 'cancelled',
  'confirmed:cancel': 'cancelled',
  'active:cancel': 'cancelled',
  'confirmed:modify': 'confirmed',
  'draft:modify': 'draft'
};

export function transitionDeload(
  state: DeloadLifecycleState,
  transition: DeloadLifecycleEvent['transition'],
  at: string
): { state: DeloadLifecycleState; event: DeloadLifecycleEvent } | { error: string } {
  const key = `${state}:${transition}`;
  const to = legalTransitions[key];
  if (!to) return { error: `illegal-lifecycle-transition:${key}` };
  // Idempotency note: duplicate confirmations are rejected because confirmed:confirm is not legal.
  return { state: to, event: { transition, from: state, to, at, actor: 'owner' } };
}

// ——— AT-11: post-deload reassessment ———
// Compares NEW eligible post-deload observations against the frozen baseline captured
// at the confirmed deload decision. Deliberately reduced deload sessions are never
// deterioration evidence. Compliance is never inferred from elapsed time alone.
// Loads are never automatically restored or increased — output is advisory only.

export type PostDeloadAssessment = {
  status: 'returned-toward-baseline' | 'performance-restored' | 'partial-improvement' | 'persistent-deterioration' | 'insufficient-evidence';
  groups: Array<{
    groupKey: string;
    frozenBaselineRepsAtLoad: { loadKg: number; reps: number } | null;
    postDeloadBest: { date: string; loadKg: number; reps: number } | null;
    repChangeAtMatchedLoad: number | null;
    evidenceDates: string[];
  }>;
  postDeloadDistinctDates: number;
  note: string;
};

export function assessPostDeload(
  sessions: CanonicalWorkoutSession[],
  input: {
    referenceDate: string;
    deloadStartDate: string;
    deloadEndDate: string;
    frozenBaseline: Record<string, { loadKg: number; reps: number }>;
    minPostDeloadDates?: number;
  }
): PostDeloadAssessment {
  const minDates = input.minPostDeloadDates ?? 2;
  const { observations } = eligibleExerciseObservations(sessions, input.referenceDate);
  // Only sessions AFTER the deload period count; deload-period sessions are excluded
  // entirely (intentionally reduced work is not performance evidence in either direction).
  const postRows = observations.filter((row) => row.date > input.deloadEndDate && row.date <= input.referenceDate);
  const groups = new Map<string, typeof postRows>();
  for (const row of postRows) groups.set(row.groupKey, [...(groups.get(row.groupKey) ?? []), row]);
  const distinctDates = new Set(postRows.map((row) => row.date)).size;

  const groupResults: PostDeloadAssessment['groups'] = [];
  let restoredCount = 0;
  let improvedCount = 0;
  let assessed = 0;
  for (const [groupKey, baseline] of Object.entries(input.frozenBaseline)) {
    const rows = (groups.get(groupKey) ?? []).sort((a, b) => a.date.localeCompare(b.date));
    const best = [...rows].sort((a, b) => b.loadKg - a.loadKg || b.reps - a.reps)[0] ?? null;
    // Compare at matched load only — direct evidence, no estimates.
    const atBaselineLoad = rows.filter((row) => row.loadKg === baseline.loadKg);
    const bestAtLoad = [...atBaselineLoad].sort((a, b) => b.reps - a.reps)[0] ?? null;
    const repChange = bestAtLoad ? bestAtLoad.reps - baseline.reps : null;
    if (rows.length > 0) {
      assessed++;
      if (repChange !== null && repChange >= 0) restoredCount++;
      else if (repChange !== null && repChange >= -1) improvedCount++;
    }
    groupResults.push({
      groupKey,
      frozenBaselineRepsAtLoad: { loadKg: baseline.loadKg, reps: baseline.reps },
      postDeloadBest: best ? { date: best.date, loadKg: best.loadKg, reps: best.reps } : null,
      repChangeAtMatchedLoad: repChange,
      evidenceDates: [...new Set(rows.map((row) => row.date))].sort()
    });
  }

  let status: PostDeloadAssessment['status'] = 'insufficient-evidence';
  if (distinctDates >= minDates && assessed > 0) {
    if (restoredCount === assessed) status = 'performance-restored';
    else if (restoredCount + improvedCount === assessed) status = 'returned-toward-baseline';
    else if (improvedCount + restoredCount > 0) status = 'partial-improvement';
    else status = 'persistent-deterioration';
  }
  return {
    status,
    groups: groupResults.sort((a, b) => a.groupKey.localeCompare(b.groupKey)),
    postDeloadDistinctDates: distinctDates,
    note: 'advisory-only: no automatic load restoration or increase; deload-period sessions excluded from evidence'
  };
}
