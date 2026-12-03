import type { CanonicalWorkoutSession, DailyCheckin } from '@form/contracts';
import { assessAdaptivePerformance, unifiedAdaptiveDecision, eligibleExerciseObservations } from './adaptiveTraining';
import { resolveRecoveryContext, type RecoveryContext } from './recoveryContext';
import { progressionAdvice, type ProgressionAdvice } from './progression';
import { canonicalIdentityKey, canonicalSegmentSemanticsKey, normalizeLoadKg } from './canonicalTraining';

// AT-03: single recommendation coordinator across Today, Progress, Live, Coach and Assistant.
// Overload authority belongs to the validated progressionAdvice engine — the adaptive
// classification may nominate, but never issues a load increase by itself. Unknown or
// missing prescription context (rep range, increments, target RIR) can never become an
// automatic load-increase recommendation.

export type ProgressionPrescription = {
  repRangeMin: number;
  repRangeMax: number;
  smallestIncrementKg: number;
  targetRir: number;
};

export type CoordinatorInput = {
  referenceDate: string;
  checkins?: DailyCheckin[];
  phase?: 'neutral' | 'pre-cut' | 'cut' | 'maintenance' | 'other' | 'unknown';
  deloadPlannedDates?: string[];
  activeDeload?: boolean;
  // Prescription context per group key (or '*' default). Absent → no overload possible.
  prescriptions?: Record<string, ProgressionPrescription>;
};

export type CoordinatedRecommendations = {
  assessment: ReturnType<typeof assessAdaptivePerformance>;
  recovery: RecoveryContext;
  decision: ReturnType<typeof unifiedAdaptiveDecision>;
  progression: Record<string, ProgressionAdvice>;
  policyVersions: { baseline: string; recovery: string; progressionEngine: 'progressionAdvice' };
};

export function coordinatedAdaptiveRecommendations(
  sessions: CanonicalWorkoutSession[],
  input: CoordinatorInput
): CoordinatedRecommendations {
  const checkins = input.checkins ?? [];
  const recovery = resolveRecoveryContext(checkins, input.referenceDate);
  const assessment = assessAdaptivePerformance(sessions, { referenceDate: input.referenceDate, deloadPlannedDates: input.deloadPlannedDates });
  const rawDecision = unifiedAdaptiveDecision({
    referenceDate: input.referenceDate,
    assessment,
    recoveryEvidenceSufficient: recovery.evidenceSufficient === true,
    recoveryImpaired: recovery.impairedRecovery,
    painOrRecoveryConcern: recovery.explicitConcern || undefined,
    phase: input.phase,
    deloadPlannedDates: input.deloadPlannedDates
  });

  // Verify every overload nomination through the progression engine with real evidence.
  const { observations } = eligibleExerciseObservations(sessions, input.referenceDate);
  const progression: Record<string, ProgressionAdvice> = {};
  const verifiedDecisions = rawDecision.exerciseDecisions.map((row) => {
    if (row.decision !== 'overload') return row;
    if (input.activeDeload) {
      return { ...row, decision: 'hold' as const, reasons: [...row.reasons, 'active_deload_blocks_overload'] };
    }
    const prescription = input.prescriptions?.[row.groupKey] ?? input.prescriptions?.['*'];
    if (!prescription) {
      return { ...row, decision: 'hold' as const, reasons: [...row.reasons, 'missing_prescription_context_no_automatic_increase'] };
    }
    // Build progression-engine evidence: distinct comparable confirmed sessions for this group.
    const groupObservations = observations.filter((observation) => observation.groupKey === row.groupKey);
    const byDate = new Map<string, typeof groupObservations>();
    for (const observation of groupObservations) byDate.set(observation.date, [...(byDate.get(observation.date) ?? []), observation]);
    const evidenceSessions = [...byDate.entries()].map(([date, rows]) => ({
      date,
      comparable: true,
      identityConfirmed: true,
      exerciseIdentity: row.groupKey,
      sets: rows.map((observation) => ({
        loadKg: observation.loadKg, fullReps: observation.reps, rir: observation.rir,
        estimated: false, incomplete: false, painOrRecoveryConcern: recovery.explicitConcern
      }))
    })).sort((a, b) => b.date.localeCompare(a.date));
    const currentLoadKg = evidenceSessions[0]?.sets.map((set) => set.loadKg).sort((a, b) => b - a)[0] ?? 0;
    const advice = progressionAdvice({
      repRangeMin: prescription.repRangeMin,
      repRangeMax: prescription.repRangeMax,
      smallestIncrementKg: prescription.smallestIncrementKg,
      targetRir: prescription.targetRir,
      phase: input.phase ?? 'unknown',
      exerciseIdentity: row.groupKey,
      recoveryEvidenceSufficient: recovery.evidenceSufficient === true,
      currentLoadKg,
      sessions: evidenceSessions
    });
    progression[row.groupKey] = advice;
    if (advice.decision === 'increase') {
      return { ...row, decision: 'overload' as const, reasons: [...row.reasons, 'progression_engine_confirmed_increase', `proposed_load_kg:${advice.proposedLoadKg}`] };
    }
    return { ...row, decision: 'hold' as const, reasons: [...row.reasons, `progression_engine_not_increase:${advice.reasons.join(',')}`] };
  });

  // Re-apply structural mutual exclusion after verification.
  const proposeDeload = rawDecision.deloadProposal.proposed;
  const finalDecisions = proposeDeload
    ? verifiedDecisions.map((row) => row.decision === 'overload' ? { ...row, decision: 'hold' as const, reasons: [...row.reasons, 'overload_suppressed_by_deload_proposal'] } : row)
    : verifiedDecisions;

  return {
    assessment,
    recovery,
    decision: { ...rawDecision, exerciseDecisions: finalDecisions },
    progression,
    policyVersions: { baseline: assessment.policy.version, recovery: recovery.coverageNote ? 'recovery-context-v1' : 'recovery-context-v1', progressionEngine: 'progressionAdvice' }
  };
}

// Re-exports used by consumers building prescription context.
export { canonicalIdentityKey, canonicalSegmentSemanticsKey, normalizeLoadKg };
