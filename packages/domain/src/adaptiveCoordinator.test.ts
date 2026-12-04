import { describe, expect, it } from 'vitest';
import type { CanonicalWorkoutSession, DailyCheckin } from '@form/contracts';
import { coordinatedAdaptiveRecommendations } from './adaptiveCoordinator';
import { stableUuid } from './canonicalTraining';

const prov = { source: 'test' as const, sourceId: null, raw: null, confidence: 'explicit' as const };
function session(date: string, load: number, reps: number, rir: number | null = 2): CanonicalWorkoutSession {
  return {
    schemaVersion: 1, revision: 0, id: stableUuid(`coord-${date}-${load}-${reps}`), legacySourceId: null, localDate: date, timezone: 'Asia/Jerusalem',
    title: 't', phase: 'neutral', status: 'completed', startedAt: `${date}T08:00:00Z`, completedAt: `${date}T09:00:00Z`,
    exercises: [{
      id: stableUuid(`coordex-${date}`), ordinal: 1, displayNameHe: 'x', displayNameEn: 'Bench', aliases: [], movementPattern: null, muscleTags: [],
      variant: null, equipment: 'barbell', equipmentConfirmed: true, loadBasis: 'external_load', loadUnit: 'kg',
      sets: [{
        id: stableUuid(`coordset-${date}`), ordinal: 1, kind: 'working', performedAt: null, groupFailure: null, groupRir: null, restAfterSeconds: null, status: 'complete',
        segments: [{
          id: stableUuid(`coordseg-${date}`), role: 'primary', loadValue: load, loadUnit: 'kg', loadBasis: 'external_load', sidesPerformed: 1,
          barMassKg: null, loadApproximate: false, barMassUnknown: false, basisDisputed: false, fullReps: reps, countedFractionalReps: null, rawReportedReps: String(reps),
          repStatus: 'exact', partialRepsCount: null, partialRepFraction: null, unquantifiedPartialReps: false, failure: null, rir, notes: '', provenance: prov
        }],
        notes: '', provenance: prov
      }],
      provenance: prov
    }],
    notes: '', provenance: prov, createdAt: `${date}T08:00:00Z`, updatedAt: `${date}T09:00:00Z`
  } as CanonicalWorkoutSession;
}
function checkin(date: string, sleepHours: number, energy: number): DailyCheckin {
  return {
    id: stableUuid(`chk-${date}`), localDate: date, steps: null, waterMl: null, sleepMinutes: Math.round(sleepHours * 60),
    trainingStatus: 'strength', hunger1to5: null, energy1to5: energy, notes: null, createdAt: `${date}T08:00:00Z`, updatedAt: `${date}T08:00:00Z`, version: 1
  };
}

const REFERENCE = '2026-03-01';
const B = ['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26'];
const R = ['2026-02-10', '2026-02-17', '2026-02-24'];

describe('AT-03 unified progressive-overload authority', () => {
  const progressing = [...B.map((d) => session(d, 100, 6)), ...R.map((d) => session(d, 100, 10))];
  const normalRecovery = ['2026-02-16','2026-02-17','2026-02-18','2026-02-19','2026-02-20','2026-02-24','2026-02-25','2026-02-26'].map((d) => checkin(d, 7.5, 4));

  it('overload nomination without prescription context never becomes automatic increase', () => {
    const result = coordinatedAdaptiveRecommendations(progressing, { referenceDate: REFERENCE, checkins: normalRecovery, phase: 'neutral' });
    const row = result.decision.exerciseDecisions[0]!;
    expect(row.decision).not.toBe('overload');
    expect(row.reasons.some((r) => r.includes('missing_prescription_context'))).toBe(true);
  });

  it('overload requires progression-engine confirmation with valid prescription context', () => {
    const result = coordinatedAdaptiveRecommendations(progressing, {
      referenceDate: REFERENCE, checkins: normalRecovery, phase: 'neutral',
      prescriptions: { '*': { repRangeMin: 6, repRangeMax: 10, smallestIncrementKg: 2.5, targetRir: 1 } }
    });
    const row = result.decision.exerciseDecisions[0]!;
    // 10 reps reaches upper boundary 10 in all recent sessions with rir 2 ≥ target 1 → engine confirms increase.
    expect(row.decision).toBe('overload');
    expect(row.reasons.some((r) => r.includes('progression_engine_confirmed_increase'))).toBe(true);
    expect(row.reasons.some((r) => r.includes('proposed_load_kg:102.5'))).toBe(true);
  });

  it('active deload blocks overload regardless of progression evidence', () => {
    const result = coordinatedAdaptiveRecommendations(progressing, {
      referenceDate: REFERENCE, checkins: normalRecovery, phase: 'neutral', activeDeload: true,
      prescriptions: { '*': { repRangeMin: 6, repRangeMax: 10, smallestIncrementKg: 2.5, targetRir: 1 } }
    });
    expect(result.decision.exerciseDecisions[0]?.decision).toBe('hold');
    expect(result.decision.exerciseDecisions[0]?.reasons).toContain('active_deload_blocks_overload');
  });

  it('unknown recovery coverage prevents progression-engine increase even with prescription', () => {
    const result = coordinatedAdaptiveRecommendations(progressing, {
      referenceDate: REFERENCE, checkins: [], phase: 'neutral',
      prescriptions: { '*': { repRangeMin: 6, repRangeMax: 10, smallestIncrementKg: 2.5, targetRir: 1 } }
    });
    expect(result.decision.exerciseDecisions[0]?.decision).not.toBe('overload');
  });
});

describe('AT-01 recovery context resolution through coordinator', () => {
  it('normal recovery check-ins do not justify deload even with broad deterioration', () => {
    const deteriorating = [...B.map((d) => session(d, 100, 8)), ...R.map((d) => session(d, 100, 5))];
    const normalRecovery = ['2026-02-16','2026-02-17','2026-02-18','2026-02-19','2026-02-20','2026-02-24','2026-02-25','2026-02-26'].map((d) => checkin(d, 7.5, 4));
    const result = coordinatedAdaptiveRecommendations(deteriorating, { referenceDate: REFERENCE, checkins: normalRecovery });
    expect(result.recovery.evidenceSufficient).toBe(true);
    expect(result.recovery.impairedRecovery).toBe(false);
    expect(result.decision.deloadProposal.proposed).toBe(false);
  });

  it('impaired recovery evidence plus broad deterioration across independent patterns proposes deload', () => {
    // three independent movement patterns — implement via distinct semantic keys
    const build = (suffix: string, name: string) => {
      const sessions = [...B.map((d) => session(d, 100, 8)), ...R.map((d) => session(d, 100, 5))];
      return sessions.map((s, i) => {
        const copy = structuredClone(s);
        copy.id = stableUuid(`${suffix}-${i}`);
        copy.exercises[0]!.displayNameEn = name;
        copy.exercises[0]!.aliases = [name.toLowerCase()];
        return copy;
      });
    };
    const sessions = [...build('a', 'Bench'), ...build('b', 'Row'), ...build('c', 'Curl')];
    const impairedRecovery = ['2026-02-16','2026-02-17','2026-02-18','2026-02-19','2026-02-20','2026-02-24','2026-02-25','2026-02-26'].map((d) => checkin(d, 5, 2));
    const result = coordinatedAdaptiveRecommendations(sessions, { referenceDate: REFERENCE, checkins: impairedRecovery });
    expect(result.recovery.impairedRecovery).toBe(true);
    expect(result.decision.deloadProposal.proposed).toBe(true);
    expect(result.decision.exerciseDecisions.every((row) => row.decision !== 'overload')).toBe(true);
  });

  it('unknown recovery (no check-ins) blocks deload — missing data stays unknown', () => {
    const deteriorating = [...B.map((d) => session(d, 100, 8)), ...R.map((d) => session(d, 100, 5))];
    const result = coordinatedAdaptiveRecommendations(deteriorating, { referenceDate: REFERENCE, checkins: [] });
    expect(result.recovery.evidenceSufficient).toBeNull();
    expect(result.decision.deloadProposal.proposed).toBe(false);
  });
});
describe('AT-04 breadth independence — QA regression 7', () => {
  it('same-exercise segment/configuration variants never inflate whole-body fatigue breadth', () => {
    // one exercise (same names/equipment) across three segment configurations — must count as ONE independent unit.
    const build = (suffix: string, loadBasis: 'external_load' | 'machine_stack' | 'per_side') => {
      const sessions = [...B.map((d) => session(d, 100, 8)), ...R.map((d) => session(d, 100, 5))];
      return sessions.map((s, i) => {
        const copy = structuredClone(s);
        copy.id = stableUuid(`indep-${suffix}-${i}`);
        copy.exercises[0]!.sets[0]!.segments[0]!.loadBasis = loadBasis;
        return copy;
      });
    };
    const sessions = [...build('a', 'external_load'), ...build('b', 'machine_stack'), ...build('c', 'per_side')];
    const impairedRecovery = ['2026-02-16','2026-02-17','2026-02-18','2026-02-19','2026-02-20','2026-02-24'].map((d) => checkin(d, 5, 2));
    const result = coordinatedAdaptiveRecommendations(sessions, { referenceDate: REFERENCE, checkins: impairedRecovery });
    expect(result.decision.deloadProposal.proposed).toBe(false);
    expect(result.decision.deloadProposal.reasons).toContain('deterioration_localized_insufficient_breadth_for_whole_body_fatigue');
  });
});

describe('AT QA regressions 6/11', () => {
  it('regression 6: changed equipment or effort context excluded — no false deterioration', () => {
    // baseline barbell external_load; recent SWITCHED to machine_stack — different comparability
    // group entirely: the external_load group simply has no recent evidence (insufficient),
    // never a deterioration reading across incompatible configurations.
    const sessions = [
      ...B.map((d) => session(d, 100, 8)),
      ...R.map((d) => {
        const s = session(d, 80, 8); // lighter load BUT machine — not comparable
        s.exercises[0]!.sets[0]!.segments[0]!.loadBasis = 'machine_stack';
        return s;
      })
    ];
    const result = coordinatedAdaptiveRecommendations(sessions, { referenceDate: REFERENCE });
    const external = result.assessment.exercises.find((row) => row.groupKey.includes('external_load'));
    // no recent external_load evidence → insufficient, NOT deteriorating
    expect(external?.classification ?? 'insufficient-evidence').not.toBe('deteriorating');
  });

  it('regression 11: volume reporting carries explicit coverage qualification', async () => {
    const { compareExerciseWeeks } = await import('./weeklyPerformance');
    const sessions = [session('2026-02-24', 100, 8), session('2026-03-02', 100, 8)];
    const result = compareExerciseWeeks(sessions, '2026-03-07');
    expect(result.exercises[0]?.volume.coverageNote).toBe('working-set-observation-subtotal-not-total-session-volume');
  });
});

// A3 cross-surface consistency: identical evidence must produce identical decisions
// through every consumer path — coordinator direct and assistant adaptive-status tool.
describe('A3 cross-surface consistency', () => {
  it('assistant adaptive-status decisions equal coordinator decisions for identical evidence', async () => {
    const sessions = [...B.map((d) => session(d, 100, 6)), ...R.map((d) => session(d, 100, 10))];
    const checkins = [checkin('2026-02-28', 7.5, 4)];
    const direct = coordinatedAdaptiveRecommendations(sessions, { referenceDate: REFERENCE, checkins });
    const { runAssistantTool } = await import('./assistantTools');
    const result = await runAssistantTool(
      { tool: 'training.adaptiveStatus', referenceDate: REFERENCE },
      {
        readCanonicalWorkouts: () => Promise.resolve(sessions),
        readCheckins: () => Promise.resolve(checkins),
        readCurrentLocalDate: () => REFERENCE
      } as never
    );
    expect(result.kind).toBe('adaptive-status');
    if (result.kind === 'adaptive-status') {
      expect(result.decision.exerciseDecisions).toEqual(direct.decision.exerciseDecisions);
      expect(result.decision.deloadProposal).toEqual(direct.decision.deloadProposal);
    }
  });
});
