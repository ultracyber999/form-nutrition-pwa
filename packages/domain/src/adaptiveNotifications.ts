// Persistent adaptive notifications — Milestone 5 domain policy.
// Records are evidence-linked, deduplicated, cooldown-bound and superseded when the
// underlying source records change. Pure domain logic; persistence wiring is separate.

export type AdaptiveNotificationKind = 'weekly-review' | 'fatigue-detected' | 'deload-proposed' | 'deload-completed' | 'progression-available';
export type AdaptiveNotificationState = 'active' | 'dismissed' | 'snoozed' | 'resolved' | 'superseded';

export type AdaptiveNotification = {
  id: string;
  kind: AdaptiveNotificationKind;
  dedupeKey: string;
  state: AdaptiveNotificationState;
  evidenceDates: string[];
  sourceFingerprint: string;
  createdAt: string;
  snoozedUntil: string | null;
  resolvedAt: string | null;
  supersededBy: string | null;
};

export type NotificationPolicy = {
  version: 'adaptive-notifications-v1';
  cooldownHours: number;
  weeklyReviewDay: number; // 0 = Sunday
};

export const defaultNotificationPolicy: NotificationPolicy = { version: 'adaptive-notifications-v1', cooldownHours: 48, weeklyReviewDay: 0 };

// Deterministic dedupe keys: same source evidence + kind never duplicates.
export function notificationDedupeKey(kind: AdaptiveNotificationKind, discriminator: string): string {
  return `${kind}:${discriminator}`;
}

export type NotificationDecision =
  | { action: 'create'; notification: Omit<AdaptiveNotification, 'id' | 'createdAt'> }
  | { action: 'skip-cooldown' | 'skip-duplicate' | 'skip-inactive' }
  | { action: 'supersede'; existingId: string; notification: Omit<AdaptiveNotification, 'id' | 'createdAt'> };

export function evaluateNotification(
  kind: AdaptiveNotificationKind,
  dedupeKeyValue: string,
  sourceFingerprint: string,
  evidenceDates: string[],
  existing: AdaptiveNotification[],
  now: string,
  policy: NotificationPolicy = defaultNotificationPolicy
): NotificationDecision {
  if (!/^\d{4}-\d{2}-\d{2}T/.test(now)) return { action: 'skip-inactive' };
  const dedupeKey = notificationDedupeKey(kind, dedupeKeyValue);
  const same = existing.filter((row) => row.dedupeKey === dedupeKey);
  const live = same.find((row) => row.state === 'active' || row.state === 'snoozed');
  if (live) {
    // Corrected source records supersede stale conclusions rather than silently coexist.
    if (live.sourceFingerprint !== sourceFingerprint) {
      return { action: 'supersede', existingId: live.id, notification: { kind, dedupeKey, state: 'active', evidenceDates, sourceFingerprint, snoozedUntil: null, resolvedAt: null, supersededBy: null } };
    }
    if (live.state === 'snoozed' && live.snoozedUntil !== null && now < live.snoozedUntil) return { action: 'skip-cooldown' };
    return { action: 'skip-duplicate' };
  }
  const recentResolved = same
    .filter((row) => row.state === 'resolved' || row.state === 'dismissed')
    .map((row) => row.resolvedAt)
    .filter((value): value is string => value !== null)
    .sort()
    .at(-1);
  if (recentResolved) {
    const elapsedHours = (Date.parse(now) - Date.parse(recentResolved)) / 3_600_000;
    if (elapsedHours < policy.cooldownHours) return { action: 'skip-cooldown' };
  }
  return { action: 'create', notification: { kind, dedupeKey, state: 'active', evidenceDates, sourceFingerprint, snoozedUntil: null, resolvedAt: null, supersededBy: null } };
}

export function applyNotificationAction(
  notification: AdaptiveNotification,
  action: 'dismiss' | 'snooze' | 'resolve',
  now: string,
  snoozeHours = 24
): AdaptiveNotification {
  if (notification.state !== 'active' && notification.state !== 'snoozed') return notification;
  if (action === 'dismiss') return { ...notification, state: 'dismissed', resolvedAt: now };
  if (action === 'resolve') return { ...notification, state: 'resolved', resolvedAt: now };
  return { ...notification, state: 'snoozed', snoozedUntil: new Date(Date.parse(now) + snoozeHours * 3_600_000).toISOString() };
}

// ——— AT-09/10: evidence-based notification identity ———
// The dedupe discriminator must be derived from the supporting EVIDENCE, never from
// today's date: unchanged evidence keeps one stable identity across days; new evidence
// creates a new episode identity; evidence that no longer qualifies resolves the alert.

export function evidenceEpisodeKey(evidenceDates: string[], affectedGroups?: string[]): string {
  const basis = [...evidenceDates].sort().join(',') + '|' + [...(affectedGroups ?? [])].sort().join(',');
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < basis.length; index++) {
    hash ^= BigInt(basis.charCodeAt(index));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).slice(0, 12);
}

export type NotificationEpisodeEvaluation = {
  dedupeKeyValue: string;
  shouldBeActive: boolean;
};

// Evaluate whether existing active/snoozed notifications of a kind are still supported
// by current evidence. Notifications whose episode no longer qualifies are resolved —
// corrected or improved performance resolves stale alerts (QA regression 15).
export function resolveStaleNotifications(
  existing: AdaptiveNotification[],
  supportedEpisodeKeys: Set<string>,
  kind: AdaptiveNotificationKind,
  now: string
): AdaptiveNotification[] {
  return existing.map((row) => {
    if (row.kind !== kind) return row;
    if (row.state !== 'active' && row.state !== 'snoozed') return row;
    const episode = row.dedupeKey.split(':').slice(1).join(':');
    if (supportedEpisodeKeys.has(episode)) return row;
    return { ...row, state: 'resolved' as const, resolvedAt: now };
  });
}
