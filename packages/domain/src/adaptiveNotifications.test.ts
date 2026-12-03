import { describe, expect, it } from 'vitest';
import { applyNotificationAction, evaluateNotification, notificationDedupeKey, type AdaptiveNotification } from './adaptiveNotifications';

const NOW = '2026-03-01T10:00:00Z';
function existing(patch: Partial<AdaptiveNotification>): AdaptiveNotification {
  return { id: 'n1', kind: 'fatigue-detected', dedupeKey: 'fatigue-detected:2026-03-01', state: 'active', evidenceDates: [], sourceFingerprint: 'fp1', createdAt: NOW, snoozedUntil: null, resolvedAt: null, supersededBy: null, ...patch };
}

describe('Milestone 5 notification policy regressions', () => {
  it('dedupe keys are deterministic per kind and discriminator', () => {
    expect(notificationDedupeKey('weekly-review', '2026-W09')).toBe('weekly-review:2026-W09');
  });
  it('creates when no existing record', () => {
    const d = evaluateNotification('fatigue-detected', '2026-03-01', 'fp1', ['2026-02-25'], [], NOW);
    expect(d.action).toBe('create');
  });
  it('never duplicates an active record with identical fingerprint', () => {
    const d = evaluateNotification('fatigue-detected', '2026-03-01', 'fp1', [], [existing({})], NOW);
    expect(d.action).toBe('skip-duplicate');
  });
  it('source correction supersedes the stale conclusion', () => {
    const d = evaluateNotification('fatigue-detected', '2026-03-01', 'fp2-corrected', [], [existing({})], NOW);
    expect(d.action).toBe('supersede');
    if (d.action === 'supersede') expect(d.existingId).toBe('n1');
  });
  it('snoozed records respect snooze window', () => {
    const snoozed = existing({ state: 'snoozed', snoozedUntil: '2026-03-02T10:00:00Z' });
    expect(evaluateNotification('fatigue-detected', '2026-03-01', 'fp1', [], [snoozed], NOW).action).toBe('skip-cooldown');
    expect(evaluateNotification('fatigue-detected', '2026-03-01', 'fp1', [], [snoozed], '2026-03-03T10:00:00Z').action).toBe('skip-duplicate');
  });
  it('cooldown after dismissal blocks rapid re-notification', () => {
    const dismissed = existing({ state: 'dismissed', resolvedAt: '2026-02-28T10:00:00Z' });
    expect(evaluateNotification('fatigue-detected', '2026-03-01', 'fp1', [], [dismissed], NOW).action).toBe('skip-cooldown');
    expect(evaluateNotification('fatigue-detected', '2026-03-01', 'fp1', [], [dismissed], '2026-03-04T10:00:00Z').action).toBe('create');
  });
  it('dismiss/snooze/resolve transitions preserve terminal states', () => {
    const active = existing({});
    expect(applyNotificationAction(active, 'dismiss', NOW).state).toBe('dismissed');
    expect(applyNotificationAction(active, 'resolve', NOW).state).toBe('resolved');
    const snoozed = applyNotificationAction(active, 'snooze', NOW, 24);
    expect(snoozed.state).toBe('snoozed');
    expect(snoozed.snoozedUntil).toBe('2026-03-02T10:00:00.000Z');
    // terminal states are immutable through further actions
    const resolved = applyNotificationAction(active, 'resolve', NOW);
    expect(applyNotificationAction(resolved, 'dismiss', NOW).state).toBe('resolved');
  });
});
