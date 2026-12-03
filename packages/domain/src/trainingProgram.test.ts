import { describe, expect, it } from 'vitest';
import type { TrainingDay, ExercisePrescription, CanonicalWorkoutSession } from '@form/contracts';
import { createProgram, editProgram, duplicateProgram, currentProgramVersion, proposePrescriptionProgression, generateProgramDeloadAdjustment, effectivePrescription, weeklyPlannedAdherence } from './trainingProgram';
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
    const program = createProgram({ id: stableUuid('prog-1'), name: 'PPL', trainingDays: [day('Push', [rx({ targetSets: 4 })])] }, NOW);
    const activeProgram = { ...program, state: 'active' as const };
    const store = {
      format: 'nivne-training-programs' as const, schemaVersion: 1 as const,
      programs: [activeProgram],
      assignments: [
        { id: stableUuid('as-1'), programId: activeProgram.id, programVersion: 1, trainingDayId: null, canonicalSessionId: null, localDate: '2026-03-02', executionState: 'completed' as const, createdAt: NOW, updatedAt: NOW },
        { id: stableUuid('as-2'), programId: activeProgram.id, programVersion: 1, trainingDayId: null, canonicalSessionId: null, localDate: '2026-03-04', executionState: 'skipped' as const, createdAt: NOW, updatedAt: NOW }
      ],
      adjustments: [],
      activeProgramId: activeProgram.id
    };
    const result = weeklyPlannedAdherence(store, [], { weekStartDate: '2026-03-01', weekEndDate: '2026-03-07' });
    expect(result.plannedSessions).toBe(2);
    expect(result.completedPlanned).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.unplannedSessions).toBe(0);
    expect(result.plannedWorkingSets).toBe(4);
  });
});
