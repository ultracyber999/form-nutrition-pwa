import type {
  TrainingProgram, TrainingProgramVersion, TrainingDay, ExercisePrescription,
  ProgramAssignment, TemporaryTrainingAdjustment, TrainingProgramStore, CanonicalWorkoutSession
} from '@form/contracts';
import { progressionAdvice } from './progression';
import { eligibleExerciseObservations } from './adaptiveTraining';
import { canonicalIdentityKey, canonicalSegmentSemanticsKey } from './canonicalTraining';

// ——— Training Program domain operations ———
// Immutable versioning: every edit produces a new version snapshot; historical
// assignments keep the version in effect when performed. Nothing here mutates
// canonical workout history.

export function createProgram(
  input: { id: string; name: string; trainingDays: TrainingDay[]; phase?: TrainingProgram['phase']; ownerGoalNote?: string | null; effectiveFromDate?: string | null },
  now: string
): TrainingProgram {
  return {
    id: input.id,
    name: input.name,
    state: 'draft',
    phase: input.phase ?? 'neutral',
    ownerGoalNote: input.ownerGoalNote ?? null,
    currentVersion: 1,
    versions: [{ version: 1, trainingDays: input.trainingDays, createdAt: now, changeNote: 'initial' }],
    effectiveFromDate: input.effectiveFromDate ?? null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null
  };
}

// Edit produces a NEW immutable version; prior versions are never modified.
export function editProgram(
  program: TrainingProgram,
  trainingDays: TrainingDay[],
  now: string,
  changeNote: string | null = null
): { program: TrainingProgram; previousVersionUnchanged: boolean } {
  const newVersion: TrainingProgramVersion = {
    version: program.currentVersion + 1,
    trainingDays,
    createdAt: now,
    changeNote
  };
  const before = JSON.stringify(program.versions);
  const next: TrainingProgram = {
    ...program,
    currentVersion: newVersion.version,
    versions: [...program.versions, newVersion],
    updatedAt: now
  };
  return { program: next, previousVersionUnchanged: JSON.stringify(program.versions) === before };
}

export function duplicateProgram(program: TrainingProgram, newId: string, now: string): TrainingProgram {
  const copy = structuredClone(program);
  copy.id = newId;
  copy.name = `${program.name} (copy)`;
  copy.state = 'draft';
  copy.createdAt = now;
  copy.updatedAt = now;
  return copy;
}

export function currentProgramVersion(program: TrainingProgram): TrainingProgramVersion | null {
  return program.versions.find((row) => row.version === program.currentVersion) ?? null;
}

// ——— §6 double progression ———
// Prescription adjustment proposals are advisory only: explicit owner confirmation
// and revision checks happen at the application layer. Nothing is automatic.

export type PrescriptionProgressionProposal = {
  prescriptionId: string;
  kind: 'increase-load' | 'progress-reps' | 'hold' | 'insufficient-evidence' | 'blocked';
  proposedLoadValue: number | null;
  reasons: string[];
  evidenceDates: string[];
};

export function proposePrescriptionProgression(
  prescription: ExercisePrescription,
  sessions: CanonicalWorkoutSession[],
  input: {
    referenceDate: string;
    phase: TrainingProgram['phase'];
    recoveryEvidenceSufficient: boolean | null;
    activeDeload: boolean;
    requiredComparableSessions?: number;
  }
): PrescriptionProgressionProposal {
  const base = { prescriptionId: prescription.id, proposedLoadValue: null, evidenceDates: [] as string[] };
  if (input.activeDeload) return { ...base, kind: 'blocked', reasons: ['active_deload_blocks_progression'] };
  // Unknown prescription values remain unknown — no increase possible without them.
  if (prescription.repRangeMin === null || prescription.repRangeMax === null || prescription.targetRir === null || prescription.equipmentIncrementKg === null) {
    return { ...base, kind: 'insufficient-evidence', reasons: ['prescription_context_unknown_no_automatic_increase'] };
  }
  const exerciseKey = `${prescription.displayNameHe.trim().toLowerCase()}|${(prescription.displayNameEn ?? '').trim().toLowerCase()}|${(prescription.variant ?? '').trim().toLowerCase()}|${prescription.equipment.trim().toLowerCase()}|${prescription.loadBasis}|${prescription.loadUnit}`;
  const { observations } = eligibleExerciseObservations(sessions, input.referenceDate);
  const groupObservations = observations.filter((row) => row.groupKey.startsWith(exerciseKey));
  const byDate = new Map<string, typeof groupObservations>();
  for (const row of groupObservations) byDate.set(row.date, [...(byDate.get(row.date) ?? []), row]);
  const currentLoad = prescription.prescribedLoadValue ?? groupObservations.map((row) => row.loadKg).sort((a, b) => b - a)[0] ?? 0;
  if (currentLoad <= 0) return { ...base, kind: 'insufficient-evidence', reasons: ['current_load_unknown'] };
  const evidenceSessions = [...byDate.entries()].map(([date, rows]) => ({
    date, comparable: true, identityConfirmed: true, exerciseIdentity: exerciseKey,
    sets: rows.map((row) => ({ loadKg: row.loadKg, fullReps: row.reps, rir: row.rir, estimated: false, incomplete: false, painOrRecoveryConcern: false }))
  })).sort((a, b) => b.date.localeCompare(a.date));
  const advice = progressionAdvice({
    repRangeMin: prescription.repRangeMin,
    repRangeMax: prescription.repRangeMax,
    smallestIncrementKg: prescription.equipmentIncrementKg,
    targetRir: prescription.targetRir,
    phase: input.phase,
    exerciseIdentity: exerciseKey,
    ...(input.requiredComparableSessions !== undefined ? { requiredComparableSessions: input.requiredComparableSessions } : {}),
    recoveryEvidenceSufficient: input.recoveryEvidenceSufficient === true,
    currentLoadKg: currentLoad,
    sessions: evidenceSessions
  });
  if (advice.decision === 'increase') {
    return { prescriptionId: prescription.id, kind: 'increase-load', proposedLoadValue: advice.proposedLoadKg, reasons: advice.reasons, evidenceDates: advice.evidenceDates };
  }
  if (advice.decision === 'blocked') return { ...base, kind: 'blocked', reasons: advice.reasons, evidenceDates: advice.evidenceDates };
  if (advice.decision === 'insufficient-evidence') return { ...base, kind: 'insufficient-evidence', reasons: advice.reasons, evidenceDates: advice.evidenceDates };
  // Double progression: load holds while repetitions progress within range.
  return { ...base, kind: advice.reasons.includes('upper_rep_boundary_not_reached_consistently') ? 'progress-reps' : 'hold', reasons: advice.reasons, evidenceDates: advice.evidenceDates };
}

// ——— §7 program-based deload ———
// Generated from actual prescriptions; becomes a temporary overlay, never a program rewrite.

export function generateProgramDeloadAdjustment(
  program: TrainingProgram,
  input: {
    id: string;
    startDate: string;
    endDate: string;
    volumeReductionPct?: number;
    intensityRetentionPct?: number;
    reducedRirTarget?: number;
  },
  now: string
): TemporaryTrainingAdjustment | { error: string } {
  const version = currentProgramVersion(program);
  if (!version) return { error: 'program-version-missing' };
  const volumeReduction = input.volumeReductionPct ?? 40;
  const intensityRetention = input.intensityRetentionPct ?? 90;
  const adjustments: TemporaryTrainingAdjustment['adjustments'] = [];
  for (const day of version.trainingDays) {
    for (const prescription of day.prescriptions) {
      const increment = prescription.equipmentIncrementKg ?? 2.5;
      const proposedLoad = prescription.prescribedLoadValue !== null
        ? Math.round((prescription.prescribedLoadValue * (intensityRetention / 100)) / increment) * increment
        : null;
      adjustments.push({
        prescriptionId: prescription.id,
        targetSets: Math.max(1, Math.round(prescription.targetSets * (1 - volumeReduction / 100))),
        prescribedLoadValue: proposedLoad,
        // Reduced effort target: higher RIR floor during deload; failure never prescribed.
        targetRir: input.reducedRirTarget ?? Math.max(prescription.targetRir ?? 2, 3),
        repRangeMin: prescription.repRangeMin,
        repRangeMax: prescription.repRangeMax
      });
    }
  }
  return {
    id: input.id,
    programId: program.id,
    sourceProgramVersion: program.currentVersion,
    kind: 'deload',
    startDate: input.startDate,
    endDate: input.endDate,
    adjustments,
    state: 'scheduled',
    createdAt: now,
    updatedAt: now
  };
}

// Effective prescription for a date: overlay adjustment wins while active, else source.
export function effectivePrescription(
  prescription: ExercisePrescription,
  adjustments: TemporaryTrainingAdjustment[],
  localDate: string
): { targetSets: number; prescribedLoadValue: number | null; targetRir: number | null; repRangeMin: number | null; repRangeMax: number | null; overlaid: boolean } {
  const active = adjustments.find((row) => (row.state === 'active' || row.state === 'scheduled') && row.startDate <= localDate && row.endDate >= localDate);
  const adjustment = active?.adjustments.find((row) => row.prescriptionId === prescription.id);
  if (!adjustment) {
    return { targetSets: prescription.targetSets, prescribedLoadValue: prescription.prescribedLoadValue, targetRir: prescription.targetRir, repRangeMin: prescription.repRangeMin, repRangeMax: prescription.repRangeMax, overlaid: false };
  }
  return {
    targetSets: adjustment.targetSets ?? prescription.targetSets,
    prescribedLoadValue: adjustment.prescribedLoadValue ?? prescription.prescribedLoadValue,
    targetRir: adjustment.targetRir ?? prescription.targetRir,
    repRangeMin: adjustment.repRangeMin ?? prescription.repRangeMin,
    repRangeMax: adjustment.repRangeMax ?? prescription.repRangeMax,
    overlaid: true
  };
}

// ——— §9 planned-versus-actual weekly adherence ———
export function weeklyPlannedAdherence(
  store: TrainingProgramStore,
  sessions: CanonicalWorkoutSession[],
  input: { weekStartDate: string; weekEndDate: string }
): {
  plannedSessions: number;
  completedPlanned: number;
  skipped: number;
  unplannedSessions: number;
  adherenceNote: string;
  plannedWorkingSets: number | null;
  actualWorkingSets: number;
} {
  const inWeek = store.assignments.filter((row) => row.localDate >= input.weekStartDate && row.localDate <= input.weekEndDate);
  const planned = inWeek.filter((row) => row.executionState === 'planned' || row.executionState === 'started' || row.executionState === 'completed' || row.executionState === 'skipped');
  const completedPlanned = inWeek.filter((row) => row.executionState === 'completed');
  const skipped = inWeek.filter((row) => row.executionState === 'skipped');
  const weekSessions = sessions.filter((row) => row.localDate >= input.weekStartDate && row.localDate <= input.weekEndDate && row.status === 'completed');
  const linkedIds = new Set(completedPlanned.map((row) => row.canonicalSessionId).filter((value): value is string => value !== null));
  const unplanned = weekSessions.filter((row) => !linkedIds.has(row.id));
  // planned working sets from the active program version day prescriptions
  const program = store.programs.find((row) => row.id === store.activeProgramId);
  const version = program ? currentProgramVersion(program) : null;
  const plannedWorkingSets = version ? version.trainingDays.reduce((sum, day) => sum + day.prescriptions.reduce((inner, rx) => inner + rx.targetSets, 0), 0) : null;
  const actualWorkingSets = weekSessions.reduce((sum, session) => sum + session.exercises.reduce((inner, ex) => inner + ex.sets.filter((set) => set.kind === 'working' && set.status === 'complete').length, 0), 0);
  return {
    plannedSessions: planned.length,
    completedPlanned: completedPlanned.length,
    skipped: skipped.length,
    unplannedSessions: unplanned.length,
    adherenceNote: planned.length === 0 ? 'no-planned-sessions-this-week' : 'planned-vs-actual',
    plannedWorkingSets,
    actualWorkingSets
  };
}

export { canonicalIdentityKey, canonicalSegmentSemanticsKey };
