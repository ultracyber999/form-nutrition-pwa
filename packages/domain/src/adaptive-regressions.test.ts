import { describe, expect, it } from 'vitest';
import type { CanonicalWorkoutSession } from '@form/contracts';
import { assessAdaptivePerformance, adaptiveSourceFingerprint, unifiedAdaptiveDecision } from './adaptiveTraining';
import { compareWeeks, weekStartFor, weeklyTrendSeries } from './weeklyPerformance';
import { stableUuid } from './canonicalTraining';

const prov = { source: 'test' as const, sourceId: null, raw: null, confidence: 'explicit' as const };
function buildSessions(count: number, load: number): CanonicalWorkoutSession[] {
  const sessions: CanonicalWorkoutSession[] = [];
  for (let index = 0; index < count; index++) {
    const date = new Date(Date.parse('2025-12-20T00:00:00Z') + index * 4 * 86400000).toISOString().slice(0, 10);
    sessions.push({
      schemaVersion: 1, revision: 0, id: stableUuid(`cs-${index}`), legacySourceId: null, localDate: date, timezone: 'Asia/Jerusalem',
      title: 't', phase: 'neutral', status: 'completed', startedAt: `${date}T08:00:00Z`, completedAt: `${date}T09:00:00Z`,
      exercises: [{
        id: stableUuid(`ce-${index}`), ordinal: 1, displayNameHe: 'x', displayNameEn: 'Bench', aliases: ['bench'], movementPattern: null, muscleTags: [],
        variant: null, equipment: 'barbell', equipmentConfirmed: true, loadBasis: 'external_load', loadUnit: 'kg',
        sets: [{
          id: stableUuid(`cst-${index}`), ordinal: 1, kind: 'working', performedAt: null, groupFailure: null, groupRir: null, restAfterSeconds: null, status: 'complete',
          segments: [{
            id: stableUuid(`csg-${index}`), role: 'primary', loadValue: load, loadUnit: 'kg', loadBasis: 'external_load', sidesPerformed: 1,
            barMassKg: null, loadApproximate: false, barMassUnknown: false, basisDisputed: false, fullReps: 8, countedFractionalReps: null, rawReportedReps: '8',
            repStatus: 'exact', partialRepsCount: null, partialRepFraction: null, unquantifiedPartialReps: false, failure: null, rir: null, notes: '', provenance: prov
          }],
          notes: '', provenance: prov
        }],
        provenance: prov
      }],
      notes: '', provenance: prov, createdAt: `${date}T08:00:00Z`, updatedAt: `${date}T09:00:00Z`
    } as CanonicalWorkoutSession);
  }
  return sessions;
}
function shiftSessions(sessions: CanonicalWorkoutSession[], days: number): CanonicalWorkoutSession[] {
  return sessions.map((session, index) => {
    const date = new Date(Date.parse(session.localDate + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
    return { ...session, id: stableUuid(`shift-${days}-${index}`), localDate: date };
  });
}

describe('Milestone 7 cache invalidation + additional regressions (directive §49/§55/§56)', () => {
  it('cache fingerprint changes when any underlying record changes, stable otherwise', () => {
    const sessions = buildSessions(15, 100);
    const original = adaptiveSourceFingerprint(sessions);
    expect(adaptiveSourceFingerprint(sessions)).toBe(original);
    const revised = sessions.map((s, i) => i === 0 ? { ...s, revision: s.revision + 1 } : s);
    expect(adaptiveSourceFingerprint(revised)).not.toBe(original);
    const reordered = [...sessions].reverse();
    expect(adaptiveSourceFingerprint(reordered)).toBe(original);
  });

  it('Israeli Sunday week boundary: Saturday belongs to the same week as its preceding Sunday', () => {
    expect(weekStartFor('2026-03-07', 0)).toBe('2026-03-01'); // Saturday
    expect(weekStartFor('2026-03-08', 0)).toBe('2026-03-08'); // Sunday new week
    expect(weekStartFor('2026-03-01', 0)).toBe('2026-03-01');
  });

  it('configurable week start: Monday week grouping places Sunday in the new week', () => {
    expect(weekStartFor('2026-03-08', 1)).toBe('2026-03-02'); // Sunday belongs to prior Monday week
    expect(weekStartFor('2026-03-09', 1)).toBe('2026-03-09'); // Monday starts fresh week
  });

  it('timezone/DST transition week: dates straddling Israel DST change stay in one week', () => {
    // Israel DST 2026: last Friday of March. March 23-28 2026 straddle the transition.
    expect(weekStartFor('2026-03-23', 0)).toBe('2026-03-22');
    expect(weekStartFor('2026-03-28', 0)).toBe('2026-03-22');
  });

  it('incomplete current week never compares full previous volume against partial current', () => {
    const sessions = [...buildSessions(6, 100), ...shiftSessions(buildSessions(6, 100), 7)];
    const result = compareWeeks(sessions, '2026-01-06'); // Tuesday — only 3 days elapsed
    expect(result.comparisonNote.startsWith('matched week-to-date')).toBe(true);
    const result2 = compareWeeks(sessions, '2026-01-10'); // Saturday — complete week
    expect(result2.comparisonNote).toBe('completed-week comparison');
  });

  it('trend series keeps explicit zero volume for weeks with no sessions', () => {
    const sparse = buildSessions(3, 100); // sessions only in first ~6 days of year
    const series = weeklyTrendSeries(sparse, '2026-03-01', 4);
    expect(series.weeks.length).toBe(4);
    const zeroWeeks = series.weeks.filter((w) => w.fullRepVolumeKg === 0 || w.fullRepVolumeKg === null);
    expect(zeroWeeks.length).toBeGreaterThan(0);
    expect(series.weeks[0]).toHaveProperty('weekStart');
    expect(typeof series.volumeTrendPctPerWeek).not.toBe('undefined');
  });

  it('overload and deload recommendations never coexist; deload wins breadth-first', () => {
    const base = buildSessions(18, 100);
    const sessions: CanonicalWorkoutSession[] = base.map((session, sessionIndex) => {
      const exercise = session.exercises[0];
      if (!exercise) return session;
      const deteriorateReps = (reps: number) => (session.localDate < '2026-02-09' ? reps : Math.max(1, Math.round(reps * 0.6)));
      const variant = (suffix: string, name: string) => ({
        ...exercise,
        id: stableUuid(`${suffix}-${sessionIndex}`),
        displayNameEn: name,
        aliases: [name.toLowerCase()],
        sets: exercise.sets.map((set) => ({
          ...set,
          segments: set.segments.map((seg) => ({ ...seg, fullReps: deteriorateReps(seg.fullReps ?? 0) }))
        }))
      });
      return {
        ...session,
        exercises: [variant('sg1', 'Bench'), variant('sg2', 'Row'), variant('sg3', 'Curl')]
      };
    });
    const assessment = assessAdaptivePerformance(sessions, { referenceDate: '2026-03-01' });
    const decision = unifiedAdaptiveDecision({ referenceDate: '2026-03-01', assessment, recoveryEvidenceSufficient: true, recoveryImpaired: true, minDeterioratedGroupsForDeload: 3 });
    expect(decision.deloadProposal.proposed).toBe(true);
    expect(decision.exerciseDecisions.every((d) => d.decision !== 'overload')).toBe(true);
  });

  it('baseline-policy reasoning is deterministic: identical inputs produce identical outputs', () => {
    const sessions = buildSessions(15, 100);
    const a = assessAdaptivePerformance(sessions, { referenceDate: '2026-03-01' });
    const b = assessAdaptivePerformance(sessions, { referenceDate: '2026-03-01' });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
