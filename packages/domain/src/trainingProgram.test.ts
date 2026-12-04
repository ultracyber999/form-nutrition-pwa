import { describe, expect, it } from 'vitest';
import type { TrainingDay, ExercisePrescription, ProgramAssignment } from '@form/contracts';
import { resolveRotationCursor, createProgram, editProgram, duplicateProgram, currentProgramVersion, proposePrescriptionProgression, generateProgramDeloadAdjustment, effectivePrescription, weeklyPlannedAdherence, capturePrescriptionSnapshot } from './trainingProgram';
import { stableUuid } from './canonicalTraining';

const NOW = '2026-03-01T10:00:00Z';
function rx(patch: Partial<ExercisePrescription> = {}): ExercisePrescription {
  return {
    id: stableUuid(`rx-${Math.random()}`), displayNameHe: 'לחיצת חזה', displayNameEn: 'Bench Press', equipment: 'barbell', variant: 'flat',
    loadBasis: 'external_load', loadUnit: 'kg', ordinal: 1, targetSets: 4, repRangeMin: 6, repRangeMax: 10,
    prescribedLoadValue: 100, targetRir: 2, restSeconds: 180, equipmentIncrementKg: 2.5,
    progressionStrategy: 'double-progression', techniqueNotes: null, ...patch
  };
}
function day(label: string, prescriptions: ExercisePrescription[]): TrainingDay {
  return { id: stableUuid(`day-${label}`), label, preferredWeekday: null, templateId: null, prescriptions, ordinal: 1 };
}

describe('training program management — acceptance fixtures', () => {
  it('program creation starts as draft version 1; edits create immutable new versions', () => {
    const program = createProgram({ id: stableUuid('prog-1'), name: 'PPL', trainingDays: [day('Push', [rx()])] }, NOW);
    expect(program.state).toBe('draft');
    expect(program.currentVersion).toBe(1);
    const v1Snapshot = JSON.stringify(program.versions[0]);
    const edited = editProgram(program, [day('Push', [rx(), rx({ ordinal: 2, displayNameEn: 'Row' })])], '2026-03-02T10:00:00Z', 'added row');
    expect(edited.program.currentVersion).toBe(2);
    expect(edited.program.versions.length).toBe(2);
    // original version byte-identical — history never rewritten
    expect(JSON.stringify(edited.program.versions[0])).toBe(v1Snapshot);
    expect(edited.previousVersionUnchanged).toBe(true);
    expect(currentProgramVersion(edited.program)?.trainingDays[0]?.prescriptions.length).toBe(2);
    // older version still retrievable for historical association
    expect(edited.program.versions.find((v) => v.version === 1)?.trainingDays[0]?.prescriptions.length).toBe(1);
  });

  it('duplication produces independent draft copy', () => {
    const program = createProgram({ id: stableUuid('prog-1'), name: 'PPL', trainingDays: [day('Push', [rx()])] }, NOW);
    const copy = duplicateProgram(program, stableUuid('prog-2'), NOW);
    expect(copy.id).not.toBe(program.id);
    expect(copy.state).toBe('draft');
    expect(copy.versions[0]?.trainingDays[0]?.prescriptions.length).toBe(1);
  });

  it('unknown prescription values never produce automatic increase', () => {
    const prescription = rx({ repRangeMin: null, targetRir: null });
    const proposal = proposePrescriptionProgression(prescription, [], { referenceDate: '2026-03-01', phase: 'neutral', recoveryEvidenceSufficient: true, activeDeload: false });
    expect(proposal.kind).toBe('insufficient-evidence');
    expect(proposal.reasons).toContain('prescription_context_unknown_no_automatic_increase');
  });

  it('active deload blocks progression proposals', () => {
    const proposal = proposePrescriptionProgression(rx(), [], { referenceDate: '2026-03-01', phase: 'neutral', recoveryEvidenceSufficient: true, activeDeload: true });
    expect(proposal.kind).toBe('blocked');
    expect(proposal.reasons).toContain('active_deload_blocks_progression');
  });

  it('program-based deload uses actual prescriptions — sets, load, increments, RIR — without overwriting the program', () => {
    const prescription = rx({ targetSets: 4, prescribedLoadValue: 100, equipmentIncrementKg: 2.5, targetRir: 1 });
    const program = createProgram({ id: stableUuid('prog-1'), name: 'PPL', trainingDays: [day('Push', [prescription])] }, NOW);
    const adjustment = generateProgramDeloadAdjustment(program, { id: stableUuid('adj-1'), startDate: '2026-03-02', endDate: '2026-03-08' }, NOW);
    if ('error' in adjustment) throw new Error(adjustment.error);
    // independently calculated: sets 4 * 0.6 = 2.4 → round 2; load 100 * 0.9 = 90 exact on 2.5 increment
    expect(adjustment.adjustments[0]?.targetSets).toBe(2);
    expect(adjustment.adjustments[0]?.prescribedLoadValue).toBe(90);
    expect(adjustment.adjustments[0]?.targetRir).toBe(3); // raised effort floor, no failure
    expect(adjustment.sourceProgramVersion).toBe(1);
    expect(adjustment.state).toBe('scheduled');
    // original program untouched
    expect(program.versions[0]?.trainingDays[0]?.prescriptions[0]?.targetSets).toBe(4);
    expect(program.versions[0]?.trainingDays[0]?.prescriptions[0]?.prescribedLoadValue).toBe(100);
  });

  it('deload overlay wins effective prescription only within its window; cancellation/expiration restores source', () => {
    const prescription = rx({ targetSets: 4, prescribedLoadValue: 100 });
    const program = createProgram({ id: stableUuid('prog-1'), name: 'PPL', trainingDays: [day('Push', [prescription])] }, NOW);
    const adjustment = generateProgramDeloadAdjustment(program, { id: stableUuid('adj-1'), startDate: '2026-03-02', endDate: '2026-03-08' }, NOW);
    if ('error' in adjustment) throw new Error(adjustment.error);
    const active = { ...adjustment, state: 'active' as const };
    const during = effectivePrescription(prescription, [active], '2026-03-05');
    expect(during.overlaid).toBe(true);
    expect(during.targetSets).toBe(2);
    expect(during.prescribedLoadValue).toBe(90);
    const after = effectivePrescription(prescription, [active], '2026-03-10');
    expect(after.overlaid).toBe(false);
    expect(after.targetSets).toBe(4);
    const cancelled = effectivePrescription(prescription, [{ ...active, state: 'cancelled' as const }], '2026-03-05');
    expect(cancelled.overlaid).toBe(false);
  });

  it('weekly planned-versus-actual adherence distinguishes planned/completed/skipped/unplanned', () => {
    const pushDay = day('Push', [rx({ targetSets: 4 })]);
    const program = createProgram({ id: stableUuid('prog-1'), name: 'PPL', trainingDays: [pushDay] }, NOW);
    const activeProgram = { ...program, state: 'active' as const };
    const store = {
      format: 'nivne-training-programs' as const, schemaVersion: 1 as const,
      programs: [activeProgram],
      assignments: [
        { id: stableUuid('as-1'), programId: activeProgram.id, programVersion: 1, trainingDayId: pushDay.id, canonicalSessionId: null, localDate: '2026-03-02', executionState: 'completed' as const, capturedPhase: null, prescriptionSnapshot: null, createdAt: NOW, updatedAt: NOW },
        { id: stableUuid('as-2'), programId: activeProgram.id, programVersion: 1, trainingDayId: pushDay.id, canonicalSessionId: null, localDate: '2026-03-04', executionState: 'skipped' as const, capturedPhase: null, prescriptionSnapshot: null, createdAt: NOW, updatedAt: NOW }
      ],
      adjustments: [],
      activeProgramId: activeProgram.id
    };
    const result = weeklyPlannedAdherence(store, [], { weekStartDate: '2026-03-01', weekEndDate: '2026-03-07' });
    expect(result.plannedSessions).toBe(2);
    expect(result.completedPlanned).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.unplannedSessions).toBe(0);
    // execution-time semantics: two planned sessions x 4 prescribed working sets each
    expect(result.plannedWorkingSets).toBe(8);
  });
});

describe('TP-02 deterministic rotation cursor', () => {
  function assignment(dayId: string, localDate: string, state: 'completed' | 'skipped' | 'unplanned', seq: number): ProgramAssignment {
    return {
      id: `a-${seq}`, programId: program3days.id, programVersion: 1, trainingDayId: state === 'unplanned' ? null : dayId,
      canonicalSessionId: `s-${seq}`, localDate, executionState: state, capturedPhase: null, prescriptionSnapshot: null, createdAt: `${localDate}T10:00:00Z`, updatedAt: `${localDate}T10:00:00Z`
    };
  }
  const program3days = (() => {
    const created = createProgram({ id: 'p-rot', name: 'rotation', trainingDays: [], phase: 'neutral' }, '2026-01-01T00:00:00Z');
    const v = created.versions[0]!;
    const day = (n: number): TrainingDay => ({ id: `d${n}`, label: `יום ${n}`, preferredWeekday: null, templateId: null, prescriptions: [], ordinal: n });
    created.versions[0] = { ...v, trainingDays: [day(1), day(2), day(3)] };
    return created;
  })();

  it('mid-cycle cursor advances through days in ordinal order', () => {
    const cursor = resolveRotationCursor(program3days, [assignment('d1', '2026-02-01', 'completed', 1)]);
    expect(cursor.nextTrainingDayId).toBe('d2');
    expect(cursor.completedCycles).toBe(0);
  });
  it('three consecutive complete rotations return to first day each time without sticking', () => {
    const seq: ProgramAssignment[] = [];
    let n = 0;
    const expectedOrder: string[] = [];
    for (let cycle = 0; cycle < 3; cycle++) {
      for (const dayId of ['d1', 'd2', 'd3']) {
        const cursor = resolveRotationCursor(program3days, seq);
        expectedOrder.push(cursor.nextTrainingDayId ?? 'null');
        seq.push(assignment(dayId, `2026-02-${String(++n).padStart(2, '0')}`, 'completed', n));
      }
    }
    expect(expectedOrder).toEqual(['d1', 'd2', 'd3', 'd1', 'd2', 'd3', 'd1', 'd2', 'd3']);
    const final = resolveRotationCursor(program3days, seq);
    expect(final.completedCycles).toBe(3);
    expect(final.nextTrainingDayId).toBe('d1');
    expect(final.cursorNote).toBe('new-cycle-after-complete-rotation');
  });
  it('skipped sessions cover the day; unplanned sessions never affect rotation', () => {
    const cursor = resolveRotationCursor(program3days, [
      assignment('d1', '2026-02-01', 'skipped', 1),
      assignment('x', '2026-02-02', 'unplanned', 2)
    ]);
    expect(cursor.nextTrainingDayId).toBe('d2');
  });
});

describe('TP-07 overlay semantics', () => {
  const rxBase = rx({ targetSets: 4, prescribedLoadValue: 100, equipmentIncrementKg: 2.5, targetRir: 1 });
  const dayBase = day('Push', [rxBase]);
  const programBase = createProgram({ id: stableUuid('tp07-prog'), name: 'P', trainingDays: [dayBase] }, NOW);
  function overlay(id: string, createdAt: string, startDate: string, endDate: string, load: number | null) {
    return {
      id, programId: programBase.id, sourceProgramVersion: 1, kind: 'deload' as const, startDate, endDate,
      adjustments: [{ prescriptionId: rxBase.id, targetSets: 2, prescribedLoadValue: load, targetRir: 3, repRangeMin: null, repRangeMax: null }],
      state: 'active' as const, createdAt, updatedAt: createdAt
    };
  }
  it('overlapping overlays resolve deterministically to the latest-created, never array order', () => {
    const older = overlay('ovl-older', '2026-03-01T08:00:00Z', '2026-03-01', '2026-03-07', 85);
    const newer = overlay('ovl-newer', '2026-03-02T08:00:00Z', '2026-03-01', '2026-03-07', 80);
    const forward = effectivePrescription(rxBase, [older, newer], '2026-03-03', programBase.id);
    const reversed = effectivePrescription(rxBase, [newer, older], '2026-03-03', programBase.id);
    expect(forward.prescribedLoadValue).toBe(80);
    expect(reversed.prescribedLoadValue).toBe(80);
  });
  it('cross-program overlays never apply; unknown-equipment semantics produce no load reduction', () => {
    const foreign = { ...overlay('ovl-foreign', NOW, '2026-03-01', '2026-03-07', 80), programId: stableUuid('other-prog') };
    const result = effectivePrescription(rxBase, [foreign], '2026-03-03', programBase.id);
    expect(result.overlaid).toBe(false);
    expect(result.prescribedLoadValue).toBe(100);
    // unknown semantics: bodyweight prescription never gets a generic percentage cut
    const bwRx = rx({ loadBasis: 'bodyweight', prescribedLoadValue: null, equipmentIncrementKg: null });
    const bwProgram = createProgram({ id: stableUuid('tp07-bw'), name: 'BW', trainingDays: [day('Day', [bwRx])] }, NOW);
    const adjustment = generateProgramDeloadAdjustment(bwProgram, { id: 'bw-adj', startDate: '2026-03-01', endDate: '2026-03-07' }, NOW);
    expect('error' in adjustment).toBe(false);
    if (!('error' in adjustment)) {
      const row = adjustment.adjustments.find((item) => item.prescriptionId === bwRx.id);
      expect(row?.prescribedLoadValue).toBeNull();
      expect(row?.targetSets).toBeLessThan(bwRx.targetSets);
    }
  });
  it('lb-unit prescriptions do not receive kg-increment rounding', () => {
    const lbRx = rx({ loadUnit: 'lb', prescribedLoadValue: 225, equipmentIncrementKg: 2.5 });
    const lbProgram = createProgram({ id: stableUuid('tp07-lb'), name: 'LB', trainingDays: [day('Day', [lbRx])] }, NOW);
    const adjustment = generateProgramDeloadAdjustment(lbProgram, { id: 'lb-adj', startDate: '2026-03-01', endDate: '2026-03-07' }, NOW);
    if (!('error' in adjustment)) {
      expect(adjustment.adjustments.find((row) => row.prescriptionId === lbRx.id)?.prescribedLoadValue).toBeNull();
    }
  });
});

describe('F-01 prescription progression correctness', () => {
  const prov = { source: 'test' as const, sourceId: null, raw: null, confidence: 'explicit' as const };
  function f01rx() {
    return {
      id: crypto.randomUUID(), displayNameHe: 'לחיצת חזה', displayNameEn: 'Bench Press', equipment: 'barbell', variant: null,
      loadBasis: 'external_load' as const, loadUnit: 'kg' as const, ordinal: 1, targetSets: 3, repRangeMin: 6, repRangeMax: 10,
      prescribedLoadValue: 40, targetRir: 1, restSeconds: null, equipmentIncrementKg: 2.5,
      progressionStrategy: 'double-progression' as const, techniqueNotes: null
    };
  }
  function f01session(date: string, reps: number[], rir = 2) {
    return {
      schemaVersion: 1 as const, revision: 0, id: crypto.randomUUID(), legacySourceId: null, localDate: date, timezone: 'Asia/Jerusalem',
      title: 'f01', phase: 'neutral' as const, status: 'completed' as const, startedAt: `${date}T08:00:00Z`, completedAt: `${date}T09:00:00Z`,
      exercises: [{
        id: crypto.randomUUID(), ordinal: 1, displayNameHe: 'לחיצת חזה', displayNameEn: 'Bench Press', aliases: [], movementPattern: null, muscleTags: [],
        variant: null, equipment: 'barbell', equipmentConfirmed: true, loadBasis: 'external_load' as const, loadUnit: 'kg' as const,
        sets: reps.map((repsCount, index) => ({
          id: crypto.randomUUID(), ordinal: index + 1, kind: 'working' as const, performedAt: null, groupFailure: null, groupRir: rir,
          restAfterSeconds: null, status: 'complete' as const,
          segments: [{
            id: crypto.randomUUID(), role: 'primary' as const, loadValue: 40, loadUnit: 'kg' as const, loadBasis: 'external_load' as const, sidesPerformed: 1,
            barMassKg: null, loadApproximate: false, barMassUnknown: false, basisDisputed: false, fullReps: repsCount, countedFractionalReps: null,
            rawReportedReps: String(repsCount), repStatus: 'exact' as const, partialRepsCount: null, partialRepFraction: null, unquantifiedPartialReps: false,
            failure: null, rir: null, notes: '', provenance: prov
          }], notes: '', provenance: prov
        })),
        provenance: prov
      }],
      notes: '', provenance: prov, createdAt: `${date}T08:00:00Z`, updatedAt: `${date}T09:00:00Z`
    };
  }
  const f01input = { referenceDate: '2026-03-01', phase: 'maintenance' as const, recoveryEvidenceSufficient: true, activeDeload: false };
  // PE-09/A1 regression: independent same-day sessions never merge to satisfy one prescription.
  it('pe09 same-day independent sessions do not combine for prescribed set count', () => {
    // f01session helper creates one session; create two same-day sessions with 1 strong set each
    const day = '2026-11-20';
    const mk = (suffix: string) => {
      const s = f01session(day, [10]);
      return { ...s, id: `${s.id}-${suffix}`, exercises: s.exercises.map((ex) => ({ ...ex, sets: ex.sets.map((set) => ({ ...set, id: `${set.id}-${suffix}` })) })) };
    };
    const sessions = [mk('a'), mk('b')];
    const proposal = proposePrescriptionProgression(f01rx(), sessions as never, { referenceDate: '2026-12-01', phase: 'neutral', recoveryEvidenceSufficient: true, activeDeload: false, requiredComparableSessions: 1 });
    // merged, the day would show 2 sets of 10/10; per-session, neither reaches targetSets=3
    expect(proposal.kind).not.toBe('increase-load');
  });
  it('pe09 lb prescription receives proposal in lb semantics', () => {
    const rx = { ...f01rx(), loadUnit: 'lb' as const, prescribedLoadValue: 100, equipmentIncrementKg: 2.5 };
    const sessions = [f01session('2026-11-18', [10, 10, 10]), f01session('2026-11-25', [10, 10, 10])];
    const proposal = proposePrescriptionProgression(rx, sessions as never, { referenceDate: '2026-12-01', phase: 'neutral', recoveryEvidenceSufficient: true, activeDeload: false, requiredComparableSessions: 2 });
    if (proposal.kind === 'increase-load') {
      // normalized kg internally; returned value must be lb-scale (not a small kg number)
      expect(proposal.proposedLoadValue).toBeGreaterThan(50);
    }
  });
  it('never increases load when only the best set reaches the upper bound (3×40 @10/8/6, range 6-10)', () => {
    const sessions = [f01session('2026-02-20', [10, 8, 6]), f01session('2026-02-25', [10, 8, 6])];
    const proposal = proposePrescriptionProgression(f01rx(), sessions as never, f01input);
    expect(proposal.kind).not.toBe('increase-load');
    expect(proposal.proposedLoadValue).toBeNull();
    expect(proposal.kind).toBe('progress-reps');
  });
  it('increases only when all prescribed working sets in all required sessions reach the upper bound with target RIR', () => {
    const sessions = [f01session('2026-02-20', [10, 10, 10]), f01session('2026-02-25', [10, 10, 10])];
    const proposal = proposePrescriptionProgression(f01rx(), sessions as never, f01input);
    expect(proposal.kind).toBe('increase-load');
    expect(proposal.proposedLoadValue).toBe(42.5);
  });
  it('a session with fewer working sets than prescribed never qualifies as evidence', () => {
    const sessions = [f01session('2026-02-20', [10]), f01session('2026-02-25', [10, 10])];
    const proposal = proposePrescriptionProgression(f01rx(), sessions as never, f01input);
    expect(proposal.kind).toBe('insufficient-evidence');
  });
  it('per-hand dumbbell loads normalize independently of barbell semantics (no cross-contamination)', () => {
    const rx = { ...f01rx(), equipment: 'dumbbell', loadBasis: 'external_load' as const };
    const sessions = [f01session('2026-02-20', [10, 8, 6]), f01session('2026-02-25', [10, 8, 6])];
    for (const session of sessions) for (const ex of session.exercises) ex.equipment = 'dumbbell';
    const proposal = proposePrescriptionProgression(rx, sessions as never, f01input);
    expect(proposal.kind).not.toBe('increase-load');
  });
});

describe('F-04 adherence and historical integrity regressions', () => {
  const NOW = '2026-03-01T10:00:00.000Z';
  it('regression A: explicit unplanned assignment counts as one unplanned session, not zero', () => {
    const program = createProgram({ id: crypto.randomUUID(), name: 'p', trainingDays: [{ id: crypto.randomUUID(), label: 'יום 1', preferredWeekday: null, templateId: null, prescriptions: [], ordinal: 1 }] }, NOW);
    const sessionId = crypto.randomUUID();
    const store = {
      format: 'nivne-training-programs' as const, schemaVersion: 1 as const,
      programs: [{ ...program, state: 'active' as const }],
      assignments: [{
        id: crypto.randomUUID(), programId: program.id, programVersion: 1, trainingDayId: null, canonicalSessionId: sessionId,
        localDate: '2026-03-03', executionState: 'unplanned' as const, capturedPhase: null, prescriptionSnapshot: null, createdAt: NOW, updatedAt: NOW
      }],
      adjustments: [], activeProgramId: program.id
    };
    const sessions = [{
      schemaVersion: 1 as const, revision: 1, id: sessionId, legacySourceId: null, localDate: '2026-03-03', timezone: 'Asia/Jerusalem',
      title: 't', phase: 'neutral' as const, status: 'completed' as const, startedAt: null, completedAt: null, exercises: [], notes: '',
      provenance: { source: 'test' as const, sourceId: null, raw: null, confidence: 'explicit' as const }, createdAt: NOW, updatedAt: NOW
    }];
    const result = weeklyPlannedAdherence(store as never, sessions as never, { weekStartDate: '2026-03-01', weekEndDate: '2026-03-07' });
    expect(result.unplannedSessions).toBe(1);
  });
  it('regression B: execution-time snapshot survives overlay cancellation — history is never rewritten', () => {
    const prescription = {
      id: crypto.randomUUID(), displayNameHe: 'לחיצה', displayNameEn: null, equipment: 'barbell', variant: null,
      loadBasis: 'external_load' as const, loadUnit: 'kg' as const, ordinal: 1, targetSets: 4, repRangeMin: 6, repRangeMax: 10,
      prescribedLoadValue: 100, targetRir: 2, restSeconds: null, equipmentIncrementKg: 2.5,
      progressionStrategy: 'double-progression' as const, techniqueNotes: null
    };
    const dayId = crypto.randomUUID();
    const program = createProgram({ id: crypto.randomUUID(), name: 'p', trainingDays: [{ id: dayId, label: 'יום 1', preferredWeekday: null, templateId: null, prescriptions: [prescription], ordinal: 1 }] }, NOW);
    const overlay = {
      id: crypto.randomUUID(), programId: program.id, sourceProgramVersion: 1, kind: 'deload' as const,
      startDate: '2026-03-01', endDate: '2026-03-07',
      adjustments: [{ prescriptionId: prescription.id, targetSets: 2, prescribedLoadValue: 90, targetRir: 4, repRangeMin: null, repRangeMax: null }],
      state: 'active' as const, createdAt: NOW, updatedAt: NOW
    };
    // capture execution-time evidence while the overlay is active
    const snapshot = capturePrescriptionSnapshot(program, { programVersion: 1, trainingDayId: dayId, localDate: '2026-03-03' }, [overlay]);
    expect(snapshot?.[0]?.targetSets).toBe(2);
    expect(snapshot?.[0]?.prescribedLoadValue).toBe(90);
    // the overlay is then cancelled — the snapshot must remain the immutable evidence
    const cancelled = { ...overlay, state: 'cancelled' as const };
    const resolutionNow = effectivePrescription(prescription, [cancelled], '2026-03-03', program.id);
    expect(resolutionNow.targetSets).toBe(4); // forward resolution no longer applies it
    expect(snapshot?.[0]?.targetSets).toBe(2); // but history is immutable: 2×90 stands
    expect(snapshot?.[0]?.overlaid).toBe(true);
  });
});

describe('A1 progression load-semantics fixture matrix', () => {
  const prov = { source: 'test' as const, sourceId: null, raw: null, confidence: 'explicit' as const };
  function rx(over: Record<string, unknown>) {
    return {
      id: crypto.randomUUID(), displayNameHe: 'תרגיל', displayNameEn: 'Ex', equipment: 'dumbbell', variant: null,
      loadBasis: 'external_load' as const, loadUnit: 'kg' as const, ordinal: 1, targetSets: 3, repRangeMin: 6, repRangeMax: 10,
      prescribedLoadValue: 40, targetRir: 1, restSeconds: null, equipmentIncrementKg: 2.5,
      progressionStrategy: 'double-progression' as const, techniqueNotes: null, ...over
    };
  }
  function sess(date: string, reps: number[], loadValue: number, over: Record<string, unknown> = {}, idSuffix = '', exOver: Record<string, unknown> = {}) {
    return {
      schemaVersion: 1 as const, revision: 0, id: crypto.randomUUID() + idSuffix, legacySourceId: null, localDate: date, timezone: 'Asia/Jerusalem',
      title: 'a1', phase: 'neutral' as const, status: 'completed' as const, startedAt: `${date}T08:00:00Z`, completedAt: `${date}T09:00:00Z`,
      exercises: [{
        id: crypto.randomUUID(), ordinal: 1, displayNameHe: 'תרגיל', displayNameEn: 'Ex', aliases: [], movementPattern: null, muscleTags: [],
        variant: null, equipment: 'dumbbell', equipmentConfirmed: true, loadBasis: 'external_load' as const, loadUnit: 'kg' as const, ...exOver,
        sets: reps.map((repsCount, index) => ({
          id: crypto.randomUUID(), ordinal: index + 1, kind: 'working' as const, performedAt: null, groupFailure: null, groupRir: 2,
          restAfterSeconds: null, status: 'complete' as const,
          segments: [{
            id: crypto.randomUUID(), role: 'primary' as const, loadValue, loadUnit: 'kg' as const, loadBasis: 'external_load' as const, sidesPerformed: 1,
            barMassKg: null, loadApproximate: false, barMassUnknown: false, basisDisputed: false, fullReps: repsCount, countedFractionalReps: null,
            rawReportedReps: String(repsCount), repStatus: 'exact' as const, partialRepsCount: null, partialRepFraction: null, unquantifiedPartialReps: false,
            failure: null, rir: null, notes: '', provenance: prov, ...over
          }], notes: '', provenance: prov
        })),
        provenance: prov
      }],
      notes: '', provenance: prov, createdAt: `${date}T08:00:00Z`, updatedAt: `${date}T09:00:00Z`
    };
  }
  const input = { referenceDate: '2026-12-01', phase: 'maintenance' as const, recoveryEvidenceSufficient: true, activeDeload: false, requiredComparableSessions: 2 };

  it('positive: per-hand dumbbell — two full qualifying sessions increase by exactly one increment in per-hand units', () => {
    const prescription = rx({ loadBasis: 'per_hand', prescribedLoadValue: 40, equipmentIncrementKg: 2 });
    const mk = (date: string) => sess(date, [10, 10, 10], 40, { loadBasis: 'per_hand', sidesPerformed: 2 }, '', { loadBasis: 'per_hand' });
    const proposal = proposePrescriptionProgression(prescription as never, [mk('2026-11-18'), mk('2026-11-25')] as never, input);
    expect(proposal.kind).toBe('increase-load');
    expect(proposal.proposedLoadValue).toBe(42); // per-hand semantics — not normalized bilateral
  });
  it('negative: per-hand with unilateral-only evidence (sidesPerformed 1) is not comparable to bilateral prescription', () => {
    const prescription = rx({ loadBasis: 'per_hand', prescribedLoadValue: 40 });
    const mk = (date: string) => sess(date, [10, 10, 10], 40, { loadBasis: 'per_hand', sidesPerformed: 1 }, '', { loadBasis: 'per_hand' });
    const proposal = proposePrescriptionProgression(prescription as never, [mk('2026-11-18'), mk('2026-11-25')] as never, input);
    expect(proposal.kind).not.toBe('increase-load');
  });
  it('positive: barbell plates per side with known bar mass — increase returned in plates-per-side semantics', () => {
    const prescription = rx({ loadBasis: 'barbell_plates_per_side', equipment: 'barbell', prescribedLoadValue: 40, equipmentIncrementKg: 2.5 });
    const mk = (date: string) => sess(date, [10, 10, 10], 40, { loadBasis: 'barbell_plates_per_side', sidesPerformed: 2, barMassKg: 20 }, '', { loadBasis: 'barbell_plates_per_side', equipment: 'barbell' });
    const sessions = [mk('2026-11-18'), mk('2026-11-25')];
    const proposal = proposePrescriptionProgression(prescription as never, sessions as never, input);
    expect(proposal.kind).toBe('increase-load');
    expect(proposal.proposedLoadValue).toBe(42.5);
  });
  it('positive: machine-stack semantics increase in stack units', () => {
    const prescription = rx({ loadBasis: 'machine_stack', equipment: 'machine', prescribedLoadValue: 60, equipmentIncrementKg: 5 });
    const mk = (date: string) => sess(date, [10, 10, 10], 60, { loadBasis: 'machine_stack' }, '', { loadBasis: 'machine_stack', equipment: 'machine' });
    const sessions = [mk('2026-11-18'), mk('2026-11-25')];
    const proposal = proposePrescriptionProgression(prescription as never, sessions as never, input);
    expect(proposal.kind).toBe('increase-load');
    expect(proposal.proposedLoadValue).toBe(65);
  });
  it('positive: lb prescription — proposal returned in lb, one increment converted', () => {
    const prescription = rx({ loadUnit: 'lb', prescribedLoadValue: 100, equipmentIncrementKg: 2.5 });
    const mk = (date: string) => sess(date, [10, 10, 10], 100, { loadUnit: 'lb' }, '', { loadUnit: 'lb' });
    const sessions = [mk('2026-11-18'), mk('2026-11-25')];
    const proposal = proposePrescriptionProgression(prescription as never, sessions as never, input);
    expect(proposal.kind).toBe('increase-load');
    // 100 lb + 2.5kg-in-lb (≈5.51) — must be lb-scale, never normalized kg
    expect(proposal.proposedLoadValue).toBeGreaterThan(104);
    expect(proposal.proposedLoadValue).toBeLessThan(107);
  });
  it('negative: kg evidence never satisfies an lb prescription comparison falsely (mixed units excluded or normalized)', () => {
    const prescription = rx({ loadUnit: 'lb', prescribedLoadValue: 100 });
    const mk = (date: string) => sess(date, [10, 10, 10], 100, { loadUnit: 'kg' }); // kg evidence, lb prescription
    const sessions = [mk('2026-11-18'), mk('2026-11-25')];
    const proposal = proposePrescriptionProgression(prescription as never, sessions as never, input);
    // 100 kg ≫ 100 lb — if compared raw this would falsely qualify; correct behavior either
    // excludes mismatched-unit evidence or compares normalized values truthfully.
    // What is forbidden: treating 100 kg as equal to 100 lb.
    if (proposal.kind === 'increase-load') throw new Error('mixed-unit comparison produced increase');
  });
  it('negative: missing prescribed load never produces a numeric proposal even with strong evidence', () => {
    const prescription = rx({ prescribedLoadValue: null });
    const mk = (date: string) => sess(date, [10, 10, 10], 40, {});
    const proposal = proposePrescriptionProgression(prescription as never, [mk('2026-11-18'), mk('2026-11-25')] as never, input);
    expect(proposal.kind).not.toBe('increase-load');
    expect(proposal.proposedLoadValue).toBeNull();
  });
  it('negative: insufficient recovery evidence blocks load increase', () => {
    const prescription = rx({});
    const mk = (date: string) => sess(date, [10, 10, 10], 40, {});
    const proposal = proposePrescriptionProgression(prescription as never, [mk('2026-11-18'), mk('2026-11-25')] as never, { ...input, recoveryEvidenceSufficient: false });
    expect(proposal.kind).not.toBe('increase-load');
  });
  it('negative: partial sessions (2 of 3 prescribed sets) never qualify even at max reps', () => {
    const prescription = rx({});
    const mk = (date: string) => sess(date, [10, 10], 40, {});
    const proposal = proposePrescriptionProgression(prescription as never, [mk('2026-11-18'), mk('2026-11-25')] as never, input);
    expect(proposal.kind).not.toBe('increase-load');
  });
});
