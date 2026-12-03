import type { DailyCheckin } from '@form/contracts';

// AT-01: shared recovery-context resolver.
// Two independent dimensions, never conflated:
// 1. evidenceSufficient — coverage: enough distinct eligible check-in dates with
//    recorded sleep or energy observations to say anything at all.
// 2. impairedRecovery — substance: the recorded evidence actually indicates impaired
//    recovery. A sufficient number of NORMAL check-ins does not establish fatigue,
//    and missing data remains unknown — never assumed impairment, never assumed wellness.

export type RecoveryContext = {
  evidenceSufficient: boolean | null;   // null = unknown (insufficient coverage to judge)
  impairedRecovery: boolean | null;     // null = unknown; false = evidence of NORMAL recovery
  distinctEligibleDates: number;
  windowDays: number;
  medianSleepHours: number | null;
  medianEnergy: number | null;
  explicitConcern: boolean;
  coverageNote: string;
  evidenceDates: string[];
};

export type RecoveryPolicy = {
  version: 'recovery-context-v1';
  windowDays: number;             // trailing observation window
  minCoveredDates: number;        // distinct dates with sleep or energy for sufficiency
  minObservationsForImpairment: number;
  impairedSleepHoursBelow: number;
  impairedEnergyAtOrBelow: number;
};

export const defaultRecoveryPolicy: RecoveryPolicy = {
  version: 'recovery-context-v1',
  windowDays: 14,
  minCoveredDates: 5,
  minObservationsForImpairment: 3,
  impairedSleepHoursBelow: 6,
  impairedEnergyAtOrBelow: 2
};

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] ?? null : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function addDaysUTC(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function resolveRecoveryContext(
  checkins: DailyCheckin[],
  referenceDate: string,
  policy: RecoveryPolicy = defaultRecoveryPolicy
): RecoveryContext {
  const windowStart = addDaysUTC(referenceDate, -(policy.windowDays - 1));
  // Distinct eligible check-in dates: within window, not future-dated, with at least
  // one recorded sleep or energy observation. Multiple same-day check-ins count once.
  const byDate = new Map<string, { sleep: number[]; energy: number[] }>();
  const explicitConcernDates = new Set<string>();
  for (const checkin of checkins) {
    const date = checkin.localDate;
    if (!date || date > referenceDate || date < windowStart) continue;
    const sleep = typeof checkin.sleepMinutes === 'number' ? checkin.sleepMinutes / 60 : null;
    const energy = typeof checkin.energy1to5 === 'number' ? checkin.energy1to5 : null;
    if (sleep === null && energy === null) continue;
    const entry = byDate.get(date) ?? { sleep: [], energy: [] };
    if (sleep !== null) entry.sleep.push(sleep);
    if (energy !== null) entry.energy.push(energy);
    if (checkin.concerningSymptoms === true) explicitConcernDates.add(date);
    byDate.set(date, entry);
  }
  const dates = [...byDate.keys()].sort();
  const distinctEligibleDates = dates.length;
  const allSleep = dates.flatMap((date) => byDate.get(date)?.sleep ?? []);
  const allEnergy = dates.flatMap((date) => byDate.get(date)?.energy ?? []);
  const medianSleepHours = median(allSleep);
  const medianEnergy = median(allEnergy);

  const evidenceSufficient = distinctEligibleDates >= policy.minCoveredDates ? true : distinctEligibleDates === 0 ? null : false;

  let impairedRecovery: boolean | null = null;
  if (evidenceSufficient === true) {
    const sleepObservations = allSleep.length;
    const energyObservations = allEnergy.length;
    const enoughSubstance = sleepObservations + energyObservations >= policy.minObservationsForImpairment;
    if (!enoughSubstance) {
      impairedRecovery = null; // coverage exists but too few substantive observations
    } else {
      const sleepImpaired = medianSleepHours !== null && medianSleepHours < policy.impairedSleepHoursBelow;
      const energyImpaired = medianEnergy !== null && medianEnergy <= policy.impairedEnergyAtOrBelow;
      // Impairment requires positive evidence in at least one recorded dimension.
      // Recorded normal values in both dimensions are evidence of NORMAL recovery (false),
      // which is itself informative: normal check-ins never justify a deload.
      impairedRecovery = sleepImpaired || energyImpaired;
    }
  }

  return {
    evidenceSufficient,
    impairedRecovery,
    distinctEligibleDates,
    windowDays: policy.windowDays,
    medianSleepHours,
    medianEnergy,
    explicitConcern: explicitConcernDates.size > 0,
    coverageNote: evidenceSufficient === null ? 'no-recovery-evidence-unknown' : evidenceSufficient === false ? 'sparse-coverage-below-sufficiency' : 'coverage-sufficient',
    evidenceDates: dates
  };
}
