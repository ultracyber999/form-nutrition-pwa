import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { CanonicalWorkoutSession } from '@form/contracts';
import { assessAdaptivePerformance } from './adaptiveTraining';
import { compareWeeks, weeklyTrendSeries } from './weeklyPerformance';
import { generateDeloadProposal } from './deloadEngine';
import { stableUuid } from './canonicalTraining';

const prov = { source: 'test' as const, sourceId: null, raw: null, confidence: 'explicit' as const };

// Synthetic realistic history builder — deterministic, no personal data.
function buildHistory(sessionCount: number, setsPerSession: number): CanonicalWorkoutSession[] {
  const sessions: CanonicalWorkoutSession[] = [];
  const start = Date.parse('2023-01-01T00:00:00Z');
  for (let index = 0; index < sessionCount; index++) {
    const date = new Date(start + Math.floor(index * 1.7) * 86400000).toISOString().slice(0, 10);
    sessions.push({
      schemaVersion: 1, revision: 0, id: stableUuid(`perf-${index}`), legacySourceId: null, localDate: date, timezone: 'Asia/Jerusalem',
      title: 't', phase: 'neutral', status: 'completed', startedAt: `${date}T08:00:00Z`, completedAt: `${date}T09:00:00Z`,
      exercises: [{
        id: stableUuid(`pe-${index}`), ordinal: 1, displayNameHe: 'לחיצה', displayNameEn: 'Press', aliases: [], movementPattern: null, muscleTags: [],
        variant: null, equipment: 'barbell', equipmentConfirmed: true, loadBasis: 'external_load', loadUnit: 'kg',
        sets: Array.from({ length: setsPerSession }, (_, setIndex) => ({
          id: stableUuid(`ps-${index}-${setIndex}`), ordinal: setIndex + 1, kind: 'working' as const, performedAt: null, groupFailure: null, groupRir: null, restAfterSeconds: null, status: 'complete' as const,
          segments: [{
            id: stableUuid(`pseg-${index}-${setIndex}`), role: 'primary' as const, loadValue: 100 + (index % 10), loadUnit: 'kg' as const, loadBasis: 'external_load' as const, sidesPerformed: 1,
            barMassKg: null, loadApproximate: false, barMassUnknown: false, basisDisputed: false, fullReps: 8, countedFractionalReps: null, rawReportedReps: '8',
            repStatus: 'exact' as const, partialRepsCount: null, partialRepFraction: null, unquantifiedPartialReps: false, failure: null, rir: null, notes: '', provenance: prov
          }],
          notes: '', provenance: prov
        })),
        provenance: prov
      }],
      notes: '', provenance: prov, createdAt: `${date}T08:00:00Z`, updatedAt: `${date}T09:00:00Z`
    } as CanonicalWorkoutSession);
  }
  return sessions;
}

function measure<T>(fn: () => T, iterations = 5): { p50: number; p95: number; result: T } {
  const times: number[] = [];
  let result!: T;
  for (let index = 0; index < iterations; index++) {
    const t0 = performance.now();
    result = fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return { p50: times[Math.floor(times.length / 2)]!, p95: times[Math.ceil(times.length * 0.95) - 1]!, result };
}

describe('Milestone 7 adaptive performance benchmarks', () => {
  it('measures analytics latency on realistic 500-session/10k-set history plus stress scenario', () => {
    const realistic = buildHistory(500, 20); // 10,000 working sets
    const stress = buildHistory(2000, 25);   // 50,000 sets stress scenario
    const referenceDate = '2026-03-01';
    const weekly500 = measure(() => compareWeeks(realistic, referenceDate));
    const trend500 = measure(() => weeklyTrendSeries(realistic, referenceDate, 12));
    const baseline500 = measure(() => assessAdaptivePerformance(realistic, { referenceDate }));
    const deload500 = measure(() => generateDeloadProposal(realistic, { referenceDate }));
    const weekly2000 = measure(() => compareWeeks(stress, referenceDate), 3);
    const baseline2000 = measure(() => assessAdaptivePerformance(stress, { referenceDate }), 3);
    const report = {
      environment: 'node vitest, deterministic synthetic history — engineering measurement, not device guarantee',
      budgets: { warmWeeklyReportP95Ms: 100, progressAnalysisP95Ms: 500, adaptiveCalculationP95Ms: 100, note: 'measurement targets, not achieved guarantees' },
      realistic500sessions10kSets: {
        weeklyComparison: { p50: +weekly500.p50.toFixed(2), p95: +weekly500.p95.toFixed(2) },
        trend12Weeks: { p50: +trend500.p50.toFixed(2), p95: +trend500.p95.toFixed(2) },
        adaptiveBaseline: { p50: +baseline500.p50.toFixed(2), p95: +baseline500.p95.toFixed(2) },
        deloadProposal: { p50: +deload500.p50.toFixed(2), p95: +deload500.p95.toFixed(2) }
      },
      stress2000sessions50kSets: {
        weeklyComparison: { p50: +weekly2000.p50.toFixed(2), p95: +weekly2000.p95.toFixed(2) },
        adaptiveBaseline: { p50: +baseline2000.p50.toFixed(2), p95: +baseline2000.p95.toFixed(2) }
      }
    };
    fs.writeFileSync(path.resolve(__dirname, '../../../docs/evidence/adaptive-performance-benchmarks.json'), JSON.stringify(report, null, 2));
    // correctness sanity on the measured path
    expect(baseline500.result.exercises.length).toBeGreaterThan(0);
    expect(weekly500.result.current.completedSessions).toBeGreaterThanOrEqual(0);
  }, 120000);
});
