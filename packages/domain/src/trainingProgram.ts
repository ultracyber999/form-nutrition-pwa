import type {
  TrainingProgram, TrainingProgramVersion, TrainingDay, ExercisePrescription,
  ProgramAssignment, TemporaryTrainingAdjustment, TrainingProgramStore, CanonicalWorkoutSession
} from '@form/contracts';
import { progressionAdvice } from './progression';
import { eligibleWorkingSetObservations } from './adaptiveTraining';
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
  // F-01: complete working-set evidence per session — never a best-set collapse.
  const { workingSets } = eligibleWorkingSetObservations(sessions, input.referenceDate);
  const groupObservations = workingSets.filter((row) => row.groupKey.startsWith(exerciseKey));
  // PE-09/A1: evidence is grouped by actual session identity — independent same-day
  // sessions are never merged to satisfy one prescribed workout.
  const bySession = new Map<string, typeof groupObservations>();
  for (const row of groupObservations) bySession.set(row.sessionId, [...(bySession.get(row.sessionId) ?? []), row]);
  const sessionRows = [...bySession.values()];
  const byDate = new Map<string, typeof groupObservations>();
  for (const rows of sessionRows) {
    const date = rows[0]?.date ?? '';
    // latest session of the date represents it for load continuity only
    const existing = byDate.get(date) ?? [];
    byDate.set(date, existing.length >= rows.length ? existing : rows);
  }
  const latestDate = [...byDate.keys()].sort().pop();
  const latestLoad = latestDate ? byDate.get(latestDate)?.[0]?.loadKg : undefined;
  // PE-09/A1: raw prescription values are never mixed with normalized kg observations.
  // Everything inside the progression analysis is normalized kg; conversion happens
  // exactly once at each boundary.
  const bilateral = prescription.loadBasis === 'per_hand' || prescription.loadBasis === 'per_side' || prescription.loadBasis === 'barbell_plates_per_side';
  const factor = bilateral ? 2 : 1;
  const LB = 0.45359237;
  // Barbell plates-per-side prescriptions express plate load only; the bar mass is
  // additive in normalized terms and must come from uniform evidence. Mixed or absent
  // bar-mass evidence makes the normalized comparison unknowable.
  const evidenceBarMass = new Set(groupObservations.map((row) => row.barMassKg ?? 0));
  const uniformBarMassKg = prescription.loadBasis === 'barbell_plates_per_side'
    ? (evidenceBarMass.size === 1 ? [...evidenceBarMass][0] ?? 0 : null)
    : 0;
  const prescribedNormalizedKg = prescription.prescribedLoadValue !== null && prescription.prescribedLoadValue !== undefined
    ? (prescription.loadUnit === 'lb' ? prescription.prescribedLoadValue * LB : prescription.prescribedLoadValue) * factor + (uniformBarMassKg ?? 0)
    : null;
  // Missing prescribed load: evidence-derived current load can inform analysis, but the
  // proposal can never be expressed in prescription semantics — reported honestly.
  const prescribedLoadMissing = prescription.prescribedLoadValue === null || prescription.prescribedLoadValue === undefined;
  const currentLoad = prescribedNormalizedKg ?? latestLoad ?? 0;
  if (currentLoad <= 0) return { ...base, kind: 'insufficient-evidence', reasons: ['current_load_unknown'] };
  // Equipment increments are defined in prescription semantics (per hand / per side /
  // per plate-side / total). The normalized increment scales by the same factor —
  // bar mass is additive and cancels in deltas.
  const normalizedIncrementKg = prescription.equipmentIncrementKg * factor;
  // F-01: a session only qualifies when it contains at least the prescribed number of
  // eligible working sets — a single strong set is never proof the prescription was satisfied.
  const evidenceSessions = sessionRows.map((rows) => ({
    date: rows[0]?.date ?? '',
    comparable: rows.length >= prescription.targetSets,
    identityConfirmed: true,
    exerciseIdentity: exerciseKey,
    sets: [...rows].sort((x, y) => x.ordinal - y.ordinal).slice(0, prescription.targetSets).map((row) => ({ loadKg: row.loadKg, fullReps: row.reps, rir: row.rir, estimated: false, incomplete: false, painOrRecoveryConcern: false }))
  })).sort((a, b) => b.date.localeCompare(a.date));
  const advice = progressionAdvice({
    repRangeMin: prescription.repRangeMin,
    repRangeMax: prescription.repRangeMax,
    smallestIncrementKg: normalizedIncrementKg,
    targetRir: prescription.targetRir,
    phase: input.phase,
    exerciseIdentity: exerciseKey,
    ...(input.requiredComparableSessions !== undefined ? { requiredComparableSessions: input.requiredComparableSessions } : {}),
    recoveryEvidenceSufficient: input.recoveryEvidenceSufficient === true,
    currentLoadKg: currentLoad,
    sessions: evidenceSessions
  });
  if (advice.decision === 'increase') {
    if (prescribedLoadMissing) {
      return { ...base, kind: 'insufficient-evidence', reasons: [...advice.reasons, 'missing_prescribed_load_proposal_not_expressible_in_prescription_semantics'], evidenceDates: advice.evidenceDates };
    }
    // PE-09/A1: proposals are returned in original prescription semantics. Because the
    // increment is defined in prescription units and normalized scaling is linear, the
    // prescription-semantics proposal is exactly prescribed + one increment (unit-converted).
    if (prescription.prescribedLoadValue === null || prescription.prescribedLoadValue === undefined || prescription.equipmentIncrementKg === null) {
      return { ...base, kind: 'insufficient-evidence', reasons: ['prescription_context_unknown_no_automatic_increase'], evidenceDates: advice.evidenceDates };
    }
    const incrementInPrescriptionUnit = prescription.loadUnit === 'lb' ? prescription.equipmentIncrementKg / LB : prescription.equipmentIncrementKg;
    const proposed = Math.round((prescription.prescribedLoadValue + incrementInPrescriptionUnit) * 10) / 10;
    return { prescriptionId: prescription.id, kind: 'increase-load', proposedLoadValue: proposed, reasons: advice.reasons, evidenceDates: advice.evidenceDates };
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
      // TP-07 unit validation: load adjustments only when equipment semantics are
      // genuinely known — kg unit, known increment, non-bodyweight basis. Otherwise
      // the overlay leaves the load unadjusted (null → source applies); we never apply
      // a generic percentage reduction against unknown equipment semantics.
      const semanticsKnown = prescription.loadUnit === 'kg'
        && prescription.equipmentIncrementKg !== null
        && prescription.equipmentIncrementKg > 0
        && prescription.loadBasis !== 'bodyweight'
        && prescription.loadBasis !== 'unknown'
        && prescription.loadBasis !== 'unknown_cable_basis';
      const increment = prescription.equipmentIncrementKg ?? 1;
      const proposedLoad = semanticsKnown && prescription.prescribedLoadValue !== null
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
// TP-07 overlay semantics:
// - deterministic overlap resolution: among in-window active/scheduled overlays the
//   latest-created wins (ties by id) — array order never decides.
// - overlays only apply to prescriptions of their own program.
// - a program edit during an active deload does not change the overlay: it keys
//   prescriptions by id against the immutable source version snapshot.
export function effectivePrescription(
  prescription: ExercisePrescription,
  adjustments: TemporaryTrainingAdjustment[],
  localDate: string,
  programId?: string
): { targetSets: number; prescribedLoadValue: number | null; targetRir: number | null; repRangeMin: number | null; repRangeMax: number | null; overlaid: boolean } {
  const candidates = adjustments
    .filter((row) => (row.state === 'active' || row.state === 'scheduled') && row.startDate <= localDate && row.endDate >= localDate)
    .filter((row) => programId === undefined || row.programId === programId)
    .sort((a, b) => (b.createdAt + b.id).localeCompare(a.createdAt + a.id));
  const active = candidates[0];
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


// F-02/F-04: immutable execution-time prescription evidence. Captured once — later
// overlay cancellation or program edits can never rewrite what was actually prescribed.
export function capturePrescriptionSnapshot(
  program: TrainingProgram,
  assignment: Pick<ProgramAssignment, 'programVersion' | 'trainingDayId' | 'localDate'>,
  adjustments: TemporaryTrainingAdjustment[]
): ProgramAssignment['prescriptionSnapshot'] {
  const version = program.versions.find((row) => row.version === assignment.programVersion);
  if (!version || !assignment.trainingDayId) return null;
  const day = version.trainingDays.find((row) => row.id === assignment.trainingDayId);
  if (!day) return null;
  return day.prescriptions.map((prescription) => {
    const effective = effectivePrescription(prescription, adjustments, assignment.localDate, program.id);
    const overlay = adjustments
      .filter((row) => (row.state === 'active' || row.state === 'scheduled') && row.startDate <= assignment.localDate && row.endDate >= assignment.localDate && row.programId === program.id)
      .sort((a, b) => (b.createdAt + b.id).localeCompare(a.createdAt + a.id))[0] ?? null;
    return {
      prescriptionId: prescription.id,
      displayNameHe: prescription.displayNameHe,
      targetSets: effective.targetSets,
      prescribedLoadValue: effective.prescribedLoadValue,
      targetRir: effective.targetRir,
      repRangeMin: effective.repRangeMin,
      repRangeMax: effective.repRangeMax,
      overlaid: effective.overlaid,
      overlayAdjustmentId: effective.overlaid && overlay ? overlay.id : null
    };
  });
}

// ——— TP-02 deterministic rotation-cycle cursor ———
// One shared resolver for Today, Training and Live. A rotation cycle completes when
// every training day of the current version has been covered by a completed or skipped
// assignment (explicit completion semantics: a skip is a decision). When the cycle is
// complete the cursor deterministically starts the next cycle instead of sticking on
// the first day. Unplanned workouts never affect the rotation.
export function resolveRotationCursor(
  program: TrainingProgram,
  assignments: readonly ProgramAssignment[]
): {
  cycleIndex: number;
  coveredDayIds: string[];
  nextTrainingDayId: string | null;
  completedCycles: number;
  cursorNote: string;
} {
  const version = currentProgramVersion(program);
  if (!version || version.trainingDays.length === 0) {
    return { cycleIndex: 0, coveredDayIds: [], nextTrainingDayId: null, completedCycles: 0, cursorNote: 'no-training-days' };
  }
  const dayIds = new Set(version.trainingDays.map((day) => day.id));
  const covering = assignments
    .filter((row) => row.programId === program.id && row.programVersion === program.currentVersion
      && row.trainingDayId !== null && dayIds.has(row.trainingDayId)
      && (row.executionState === 'completed' || row.executionState === 'skipped'))
    .sort((a, b) => (a.localDate + a.createdAt + a.id).localeCompare(b.localDate + b.createdAt + b.id));
  const covered = new Set<string>();
  let completedCycles = 0;
  for (const assignment of covering) {
    const dayId = assignment.trainingDayId as string;
    if (covered.has(dayId)) {
      // A repeated day means the owner started a new cycle explicitly: reset coverage.
      covered.clear();
    }
    covered.add(dayId);
    if (covered.size === dayIds.size) {
      completedCycles += 1;
      covered.clear();
    }
  }
  const nextDay = version.trainingDays.find((day) => !covered.has(day.id)) ?? null;
  return {
    cycleIndex: completedCycles,
    coveredDayIds: [...covered],
    nextTrainingDayId: nextDay?.id ?? null,
    completedCycles,
    cursorNote: covered.size === 0 && completedCycles > 0 ? 'new-cycle-after-complete-rotation' : 'mid-cycle'
  };
}

// ——— §9/TP-09 planned-versus-actual adherence ———
// Correctness rules:
// - planned working sets derive from the program version CAPTURED ON THE ASSIGNMENT
//   (never the current version retroactively) with overlay prescriptions effective at
//   the assignment localDate — deload-adjusted actual work is compared against
//   deload-adjusted targets.
// - no invented weekly denominator: flexible rotation has no weekly target unless
//   explicit scheduled assignments exist. The period semantics are stated explicitly.
export function weeklyPlannedAdherence(
  store: TrainingProgramStore,
  sessions: CanonicalWorkoutSession[],
  input: { weekStartDate: string; weekEndDate: string; semantics?: 'calendar-week' | 'rolling-period' }
): {
  plannedSessions: number;
  completedPlanned: number;
  partiallyCompleted: number;
  skipped: number;
  substituted: number;
  unplannedSessions: number;
  adherenceNote: string;
  plannedWorkingSets: number | null;
  actualWorkingSets: number;
} {
  const inWeek = store.assignments.filter((row) => row.localDate >= input.weekStartDate && row.localDate <= input.weekEndDate);
  const plannedStates = new Set(['planned', 'started', 'completed', 'skipped', 'substituted']);
  const planned = inWeek.filter((row) => row.trainingDayId !== null && plannedStates.has(row.executionState));
  const completedPlanned = inWeek.filter((row) => row.executionState === 'completed' && row.trainingDayId !== null);
  const partiallyCompleted = inWeek.filter((row) => row.executionState === 'started' && row.trainingDayId !== null);
  const skipped = inWeek.filter((row) => row.executionState === 'skipped');
  const substituted = inWeek.filter((row) => row.executionState === 'substituted');
  const weekSessions = sessions.filter((row) => row.localDate >= input.weekStartDate && row.localDate <= input.weekEndDate && row.status === 'completed');
  const linkedIds = new Set(inWeek.map((row) => row.canonicalSessionId).filter((value): value is string => value !== null));
  // F-04 regression A: an explicit unplanned assignment IS one unplanned session — never zero.
  const explicitUnplanned = inWeek.filter((row) => row.executionState === 'unplanned');
  const unplanned = weekSessions.filter((row) => !linkedIds.has(row.id));
  const unplannedCount = unplanned.length + explicitUnplanned.filter((row) => !unplanned.some((s) => s.id === row.canonicalSessionId)).length;
  // Planned working sets at execution time: the version recorded on each assignment
  // plus any overlay effective on that localDate. Unknown days contribute 0, never guesses.
  let plannedWorkingSets: number | null = 0;
  for (const assignment of planned) {
    const program = store.programs.find((row) => row.id === assignment.programId);
    const version = program?.versions.find((row) => row.version === assignment.programVersion);
    const day = version?.trainingDays.find((row) => row.id === assignment.trainingDayId);
    if (!program || !version || !day) continue;
    for (const prescription of day.prescriptions) {
      const snap = assignment.prescriptionSnapshot?.find((row) => row.prescriptionId === prescription.id);
      const effective = snap
        ? { targetSets: snap.targetSets, prescribedLoadValue: snap.prescribedLoadValue, targetRir: snap.targetRir, repRangeMin: snap.repRangeMin, repRangeMax: snap.repRangeMax, overlaid: snap.overlaid }
        : effectivePrescription(prescription, store.adjustments, assignment.localDate);
      plannedWorkingSets += effective.targetSets;
    }
  }
  if (planned.length === 0) plannedWorkingSets = null;
  const actualWorkingSets = weekSessions.reduce((sum, session) => sum + session.exercises.reduce((inner, ex) => inner + ex.sets.filter((set) => set.kind === 'working' && set.status === 'complete').length, 0), 0);
  return {
    plannedSessions: planned.length,
    completedPlanned: completedPlanned.length,
    partiallyCompleted: partiallyCompleted.length,
    skipped: skipped.length,
    substituted: substituted.length,
    unplannedSessions: unplannedCount,
    adherenceNote: planned.length === 0
      ? `no-planned-sessions-in-period (${input.semantics ?? 'calendar-week'} ${input.weekStartDate}→${input.weekEndDate}; flexible rotation has no weekly denominator)`
      : `planned-vs-actual (${input.semantics ?? 'calendar-week'} ${input.weekStartDate}→${input.weekEndDate})`,
    plannedWorkingSets,
    actualWorkingSets
  };
}

export { canonicalIdentityKey, canonicalSegmentSemanticsKey };
