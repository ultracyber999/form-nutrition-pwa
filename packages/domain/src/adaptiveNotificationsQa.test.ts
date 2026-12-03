import { describe, expect, it } from 'vitest';
import { evaluateNotification, applyNotificationAction, evidenceEpisodeKey, resolveStaleNotifications, notificationDedupeKey, type AdaptiveNotification } from './adaptiveNotifications';

const NOW = '2026-03-01T10:00:00Z';
function active(kind: AdaptiveNotification['kind'], dedupeKeyValue: string, fingerprint = 'fp'): AdaptiveNotification {
  return { id: `id-${dedupeKeyValue}`, kind, dedupeKey: notificationDedupeKey(kind, dedupeKeyValue), state: 'active', evidenceDates: ['2026-02-20'], sourceFingerprint: fingerprint, createdAt: NOW, snoozedUntil: null, resolvedAt: null, supersededBy: null };
}

describe('AT-09/10 notification correctness — QA regressions 14/15', () => {
  it('evidence episode key is stable across days for unchanged evidence (regression 14)', () => {
    const dates = ['2026-02-20', '2026-02-24'];
    expect(evidenceEpisodeKey(dates)).toBe(evidenceEpisodeKey([...dates].reverse()));
    expect(evidenceEpisodeKey(dates)).not.toBe(evidenceEpisodeKey([...dates, '2026-02-27']));
  });

  it('unchanged evidence does not create a new notification on subsequent days', () => {
    const episode = evidenceEpisodeKey(['2026-02-20']);
    const existing = [active('fatigue-detected', episode)];
    const day1 = evaluateNotification('fatigue-detected', episode, 'fp', ['2026-02-20'], existing, NOW);
    expect(day1.action).toBe('skip-duplicate');
    const day2 = evaluateNotification('fatigue-detected', episode, 'fp', ['2026-02-20'], existing, '2026-03-02T10:00:00Z');
    expect(day2.action).toBe('skip-duplicate');
  });

  it('corrected or improved performance resolves stale alerts (regression 15)', () => {
    const episode = evidenceEpisodeKey(['2026-02-20']);
    const existing = [active('fatigue-detected', episode)];
    // evidence no longer supports any episode → resolve
    const resolved = resolveStaleNotifications(existing, new Set(), 'fatigue-detected', '2026-03-03T10:00:00Z');
    expect(resolved[0]?.state).toBe('resolved');
    expect(resolved[0]?.resolvedAt).toBe('2026-03-03T10:00:00Z');
    // still-supported episode stays active
    const kept = resolveStaleNotifications(existing, new Set([episode]), 'fatigue-detected', '2026-03-03T10:00:00Z');
    expect(kept[0]?.state).toBe('active');
  });

  it('evidence-change supersession replaces stale conclusions', () => {
    const episode = evidenceEpisodeKey(['2026-02-20']);
    const existing = [active('fatigue-detected', episode, 'oldfp')];
    const outcome = evaluateNotification('fatigue-detected', episode, 'newfp', ['2026-02-20'], existing, NOW);
    expect(outcome.action).toBe('supersede');
  });

  it('terminal states are immutable; snooze persists with cooldown', () => {
    const n = active('deload-proposed', 'ep1');
    const snoozed = applyNotificationAction(n, 'snooze', NOW, 48);
    expect(snoozed.state).toBe('snoozed');
    expect(snoozed.snoozedUntil).not.toBeNull();
    const dismissed = applyNotificationAction(snoozed, 'dismiss', NOW);
    expect(dismissed.state).toBe('dismissed');
    const immutable = applyNotificationAction(dismissed, 'snooze', NOW);
    expect(immutable.state).toBe('dismissed');
  });
});
