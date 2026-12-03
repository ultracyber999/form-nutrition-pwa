import { describe, expect, it } from 'vitest';
import type { CanonicalSegment, CanonicalWorkoutSession } from '@form/contracts';
import { assessCuttingStrengthRetention } from './adaptiveTraining';
import { generateDeloadProposal, transitionDeload, defaultDeloadPolicy } from './deloadEngine';
import { stableUuid } from './canonicalTraining';

const prov = { source: 'test' as const, sourceId: null, raw: null, confidence: 'explicit' as const };
let n = 0;
function mkSession(date: string, load: number, reps: number, phase: string): CanonicalWorkoutSession {
  const segment: CanonicalSegment = {
    id: stableUuid(`seg-${++n}`), role: 'primary', loadValue: load, loadUnit: 'kg', loadBasis: 'external_load', sidesPerformed: 1,
    barMassKg: null, loadApproximate: false, barMassUnknown: false, basisDisputed: false, fullReps: reps, countedFractionalReps: null,
    rawReportedReps: String(reps), repStatus: 'exact', partialRepsCount: null, partialRepFraction: null, unquantifiedPartialReps: false,
    failure: null, rir: null, notes: '', provenance: prov
  };
  return {
    schemaVersion: 1, revision: 0, id: stableUuid(`s-${date}-${++n}`), legacySourceId: null, localDate: date, timezone: 'Asia/Jerusalem',
    title: 't', phase, status: 'completed', startedAt: `${date}T08:00:00Z`, completedAt: `${date}T09:00:00Z`,
    exercises: [{
      id: stableUuid(`e-${n}`), ordinal: 1, displayNameHe: 'לחיצה', displayNameEn: 'Press', aliases: [], movementPattern: null, muscleTags: [],
      variant: null, equipment: 'machine', equipmentConfirmed: true, loadBasis: 'external_load', loadUnit: 'kg',
      sets: [{ id: stableUuid(`set-${n}`), ordinal: 1, kind: 'working' as const, performedAt: null, groupFailure: null, groupRir: null, restAfterSeconds: null, status: 'complete' as const, segments: [segment], notes: '', provenance: prov }],
      provenance: prov
    }],
    notes: '', provenance: prov, createdAt: `${date}T08:00:00Z`, updatedAt: `${date}T09:00:00Z`
  } as CanonicalWorkoutSession;
}

describe('Milestone 3 cutting strength retention', () => {
  it('retention within tolerance is success; only verified pre-cut evidence qualifies', () => {
    const sessions = [
      mkSession('2026-01-05', 100, 8, 'pre-cut'),   // e1rm 126.67
      mkSession('2026-01-12', 100, 8, 'pre-cut'),
      mkSession('2026-01-19', 100, 8, 'neutral'),   // EXCLUDED: neutral is not verified pre-cut evidence
      mkSession('2026-02-10', 100, 7, 'cut'),       // e1rm 123.33 → -2.6% retained
    ];
    const result = assessCuttingStrengthRetention(sessions, { referenceDate: '2026-03-01', cutStartDate: '2026-02-01' });
    const row = result[0]!;
    expect(row.classification).toBe('retained');
    expect(row.retentionPct).toBeCloseTo(-2.63, 1);
    // the neutral-phase session must not appear in baseline evidence
    expect(row.evidenceDates).not.toContain('2026-01-19');
  });
  it('loss beyond threshold classifies as lost or at-risk', () => {
    const sessions = [
      mkSession('2026-01-05', 100, 8, 'pre-cut'),
      mkSession('2026-01-12', 100, 8, 'pre-cut'),
      mkSession('2026-02-10', 100, 4, 'cut')   // e1rm 113.33 → -10.5%
    ];
    const row = assessCuttingStrengthRetention(sessions, { referenceDate: '2026-03-01', cutStartDate: '2026-02-01' })[0]!;
    expect(['at-risk', 'lost']).toContain(row.classification);
    expect(row.retentionPct).toBeCloseTo(-10.53, 1);
  });
});

describe('Milestone 4 deload proposal engine', () => {
  it('generates deterministic editable proposal with equipment-aware rounding', () => {
    const sessions = [mkSession('2026-02-25', 100, 6, 'neutral')];
    const proposal = generateDeloadProposal(sessions, { referenceDate: '2026-03-01' });
    const ex = proposal.exercises[0]!;
    // raw: 100 * 0.9 = 90 → rounded to 2.5 increment = 90
    expect(ex.proposedLoadKg).toBe(90);
    expect(ex.roundingAppliedKg).toBeCloseTo(0, 5);
    expect(ex.proposedSetsPerSession).toBe(Math.max(1, Math.round(1 * 0.6))); // 1 observed working set in fixture
    expect(proposal.policyVersion).toBe('deload-v1');
    expect(proposal.durationDays).toBe(defaultDeloadPolicy.durationDays);
  });
  it('rounding follows custom equipment increment', () => {
    const sessions = [mkSession('2026-02-25', 97, 6, 'neutral')];
    const proposal = generateDeloadProposal(sessions, { referenceDate: '2026-03-01', equipmentIncrementsKg: {} });
    const ex = proposal.exercises[0]!;
    // raw 87.3 → nearest 2.5 = 87.5
    expect(ex.proposedLoadKg).toBe(87.5);
  });
  it('lifecycle enforces legal transitions and rejects duplicates', () => {
    expect(transitionDeload('draft', 'confirm', '2026-03-01T10:00:00Z')).toMatchObject({ state: 'confirmed' });
    expect(transitionDeload('confirmed', 'confirm', '2026-03-01T10:00:00Z')).toMatchObject({ error: expect.stringContaining('illegal') });
    expect(transitionDeload('confirmed', 'activate', '2026-03-01T10:00:00Z')).toMatchObject({ state: 'active' });
    expect(transitionDeload('active', 'complete', '2026-03-08T10:00:00Z')).toMatchObject({ state: 'completed' });
    expect(transitionDeload('draft', 'activate', '2026-03-01T10:00:00Z')).toMatchObject({ error: expect.stringContaining('illegal') });
    expect(transitionDeload('active', 'cancel', '2026-03-03T10:00:00Z')).toMatchObject({ state: 'cancelled' });
    expect(transitionDeload('completed', 'modify', '2026-03-09T10:00:00Z')).toMatchObject({ error: expect.stringContaining('illegal') });
  });
});


describe('AT-11 post-deload reassessment (QA regression 16)', () => {
  it('uses only eligible post-deload observations against frozen baseline; deload sessions excluded', async () => {
    const { assessPostDeload } = await import('./deloadEngine');
    const { eligibleExerciseObservations } = await import('./adaptiveTraining');
    const post = [mkSession('2026-02-25', 100, 8, 'neutral'), mkSession('2026-02-27', 100, 8, 'neutral')];
    const key = eligibleExerciseObservations(post, '2026-03-01').observations[0]?.groupKey ?? 'none';
    const result = assessPostDeload(post, {
      referenceDate: '2026-03-01',
      deloadStartDate: '2026-02-16', deloadEndDate: '2026-02-22',
      frozenBaseline: { [key]: { loadKg: 100, reps: 8 } }
    });
    expect(result.status).toBe('performance-restored');
    expect(result.note).toContain('advisory-only');
    expect(result.groups.every((g) => g.evidenceDates.every((d) => d > '2026-02-22'))).toBe(true);
  });

  it('persistent deterioration detected when post-deload reps stay below baseline at matched load', async () => {
    const { assessPostDeload } = await import('./deloadEngine');
    const { eligibleExerciseObservations: elig } = await import('./adaptiveTraining');
    const post = [mkSession('2026-02-25', 100, 5, 'neutral'), mkSession('2026-02-27', 100, 5, 'neutral')];
    const key = elig(post, '2026-03-01').observations[0]?.groupKey ?? 'none';
    const result = assessPostDeload(post, {
      referenceDate: '2026-03-01', deloadStartDate: '2026-02-16', deloadEndDate: '2026-02-22',
      frozenBaseline: { [key]: { loadKg: 100, reps: 8 } }
    });
    const group = result.groups.find((g) => g.groupKey === key);
    expect(group?.repChangeAtMatchedLoad).toBe(-3);
    expect(result.status).toBe('persistent-deterioration');
  });

  it('insufficient evidence when no eligible post-deload observations exist — compliance never inferred from time', async () => {
    const { assessPostDeload } = await import('./deloadEngine');
    const result = assessPostDeload([], {
      referenceDate: '2026-03-01', deloadStartDate: '2026-02-16', deloadEndDate: '2026-02-22',
      frozenBaseline: { whatever: { loadKg: 100, reps: 8 } }
    });
    expect(result.status).toBe('insufficient-evidence');
  });
});
