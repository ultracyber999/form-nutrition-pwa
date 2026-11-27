export type ProgressionSetEvidence = {
  loadKg: number;
  fullReps: number | null;
  rir?: number | null;
  estimated?: boolean;
  incomplete?: boolean;
  painOrRecoveryConcern?: boolean;
};
export type ProgressionSessionEvidence = {
  date: string;
  exerciseIdentity: string;
  identityConfirmed: boolean;
  comparable: boolean;
  sets: ProgressionSetEvidence[];
};
export type ProgressionAdviceInput = {
  repRangeMin: number;
  repRangeMax: number;
  smallestIncrementKg: number;
  targetRir: number;
  phase: 'neutral' | 'pre-cut' | 'cut' | 'maintenance' | 'other' | 'unknown';
  exerciseIdentity: string;
  requiredComparableSessions?: number;
  recoveryEvidenceSufficient?: boolean;
  currentLoadKg: number;
  sessions: ProgressionSessionEvidence[];
};
export type ProgressionAdvice = {
  decision: 'increase' | 'hold' | 'insufficient-evidence' | 'blocked';
  proposedLoadKg: number | null;
  evidenceDates: string[];
  reasons: string[];
  confidence: 'high' | 'medium' | 'low';
};

/** Deterministic advisory-only progression policy. It never mutates a plan or target. */
export function progressionAdvice(input: ProgressionAdviceInput): ProgressionAdvice {
  const required = input.requiredComparableSessions ?? 2;
  const finite=[input.repRangeMin,input.repRangeMax,input.smallestIncrementKg,input.targetRir,input.currentLoadKg].every(Number.isFinite);
  if (!finite || input.repRangeMin < 1 || input.repRangeMax < input.repRangeMin || input.smallestIncrementKg <= 0 || input.targetRir < 0 || input.targetRir > 10 || input.currentLoadKg <= 0 || !Number.isInteger(required) || required < 1 || input.exerciseIdentity.trim().length === 0) {
    return { decision:'insufficient-evidence', proposedLoadKg:null, evidenceDates:[], reasons:['invalid_progression_configuration'], confidence:'low' };
  }
  const sessions = input.sessions
    .filter((session) => session.comparable && session.identityConfirmed && session.exerciseIdentity === input.exerciseIdentity && session.sets.length > 0)
    .sort((a,b) => b.date.localeCompare(a.date));
  if (sessions.some((session) => !/^\d{4}-\d{2}-\d{2}$/.test(session.date) || Number.isNaN(Date.parse(`${session.date}T00:00:00Z`)))) {
    return { decision:'insufficient-evidence', proposedLoadKg:null, evidenceDates:[], reasons:['invalid_evidence_date'], confidence:'low' };
  }
  const uniqueDates = new Set(sessions.map((session) => session.date));
  if (uniqueDates.size !== sessions.length) {
    return { decision:'insufficient-evidence', proposedLoadKg:null, evidenceDates:sessions.map((session) => session.date).sort(), reasons:['conflicting_same_day_evidence_requires_manual_resolution'], confidence:'low' };
  }
  sessions.splice(required);
  const evidenceDates = sessions.map((session) => session.date).sort();
  if (sessions.length < required) {
    return { decision:'insufficient-evidence', proposedLoadKg:null, evidenceDates, reasons:['insufficient_distinct_comparable_confirmed_sessions'], confidence:'low' };
  }
  const allSets = sessions.flatMap((session) => session.sets);
  if (allSets.some((set) => !Number.isFinite(set.loadKg) || set.loadKg <= 0 || (set.fullReps !== null && (!Number.isInteger(set.fullReps) || set.fullReps < 0 || set.fullReps > 300)) || (set.rir !== null && set.rir !== undefined && (!Number.isFinite(set.rir) || set.rir < 0 || set.rir > 10)))) {
    return { decision:'insufficient-evidence', proposedLoadKg:null, evidenceDates, reasons:['invalid_per_set_evidence_values'], confidence:'low' };
  }
  if (allSets.some((set) => set.painOrRecoveryConcern)) {
    return { decision:'blocked', proposedLoadKg:null, evidenceDates, reasons:['pain_or_recovery_concern'], confidence:'high' };
  }
  if (allSets.some((set) => set.incomplete || set.estimated || set.fullReps === null)) {
    return { decision:'insufficient-evidence', proposedLoadKg:null, evidenceDates, reasons:['missing_estimated_or_incomplete_repetitions'], confidence:'low' };
  }
  if (allSets.some((set) => set.rir === null || set.rir === undefined)) {
    return { decision:'insufficient-evidence', proposedLoadKg:null, evidenceDates, reasons:['rir_unknown'], confidence:'low' };
  }
  if (allSets.some((set) => Math.abs(set.loadKg - input.currentLoadKg) > 0.000001)) {
    return { decision:'insufficient-evidence', proposedLoadKg:null, evidenceDates, reasons:['not_same_load_or_not_directly_comparable'], confidence:'low' };
  }
  if (input.phase === 'unknown' || input.phase === 'other') {
    return { decision:'hold', proposedLoadKg:input.currentLoadKg, evidenceDates, reasons:['unknown_phase_conservative_hold'], confidence:'low' };
  }
  if (input.recoveryEvidenceSufficient !== true) {
    return { decision:'insufficient-evidence', proposedLoadKg:null, evidenceDates, reasons:['insufficient_independent_recovery_evidence'], confidence:'low' };
  }
  if (input.phase === 'cut') {
    return { decision:'hold', proposedLoadKg:input.currentLoadKg, evidenceDates, reasons:['cut_phase_prioritizes_consistent_performance_not_pr_pressure'], confidence:'medium' };
  }
  const upperReached = allSets.every((set) => (set.fullReps ?? 0) >= input.repRangeMax);
  const recoveryEnough = allSets.every((set) => (set.rir ?? -1) >= input.targetRir);
  if (upperReached && recoveryEnough) {
    return { decision:'increase', proposedLoadKg:round3(input.currentLoadKg + input.smallestIncrementKg), evidenceDates, reasons:['upper_rep_boundary_reached_in_required_comparable_sessions','target_rir_preserved'], confidence:'high' };
  }
  return { decision:'hold', proposedLoadKg:input.currentLoadKg, evidenceDates, reasons:[upperReached ? 'target_rir_not_met' : 'upper_rep_boundary_not_reached_consistently'], confidence:'medium' };
}
function round3(n:number){return Math.round(n*1000)/1000;}
