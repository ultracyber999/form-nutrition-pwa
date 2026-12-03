import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { FormDatabase } from './db';
import { FormRepository } from './repository';
import type { DeloadPlan, AdaptiveNotificationRecord } from '@form/contracts';

const repo = (name: string) => new FormRepository(new FormDatabase(name), () => new Date('2026-03-01T10:00:00Z'));

const plan: DeloadPlan = {
  id: '7a000000-0000-4000-8000-0000000000d1', policyVersion: 'deload-v1',
  exercises: [{ groupKey: 'bench|external', referenceLoadKg: 100, referenceSetsPerSession: 3, proposedLoadKg: 90, proposedSetsPerSession: 2, roundingAppliedKg: 0 }],
  durationDays: 7, state: 'draft', evidenceDates: ['2026-02-25'], scheduledStartDate: null, originalProgramSnapshot: null,
  lifecycleEvents: [], createdAt: '2026-03-01T10:00:00Z', updatedAt: '2026-03-01T10:00:00Z'
};
const notification: AdaptiveNotificationRecord = {
  id: '7a000000-0000-4000-8000-0000000000d2', kind: 'fatigue-detected', dedupeKey: 'fatigue-detected:2026-03-01', state: 'active',
  evidenceDates: ['2026-02-25'], sourceFingerprint: 'fp1', createdAt: '2026-03-01T10:00:00Z', snoozedUntil: null, resolvedAt: null, supersededBy: null
};

describe('Milestone 7 adaptive persistence', () => {
  it('persists deload plans and notifications with lifecycle events through reload', async () => {
    const r = repo('adaptive-persist-a');
    try {
      await r.saveDeloadPlan(plan);
      await r.applyAdaptiveNotification(notification);
      const store = await r.getAdaptiveStore();
      expect(store.deloadPlans[0]?.state).toBe('draft');
      // lifecycle: confirm then activate
      const confirmed = { ...store.deloadPlans[0]!, state: 'confirmed' as const, lifecycleEvents: [{ transition: 'confirm' as const, from: 'draft' as const, to: 'confirmed' as const, at: '2026-03-01T10:00:00Z', actor: 'owner' as const }] };
      await r.saveDeloadPlan(confirmed);
      const reloaded = await r.getAdaptiveStore();
      expect(reloaded.deloadPlans[0]?.state).toBe('confirmed');
      expect(reloaded.deloadPlans[0]?.lifecycleEvents).toHaveLength(1);
      expect(reloaded.notifications[0]?.kind).toBe('fatigue-detected');
      expect(reloaded.preferences.weekStartDay).toBe(0);
    } finally { await r.db.delete(); }
  });
  it('backup export/import preserves adaptive store; older backups without it remain valid', async () => {
    const source = repo('adaptive-backup-source');
    const restore = repo('adaptive-backup-restore');
    try {
      await source.saveDeloadPlan(plan);
      await source.applyAdaptiveNotification(notification);
      const exported = await source.exportBundle();
      expect(exported.adaptiveStore?.deloadPlans).toHaveLength(1);
      await restore.importBundle(JSON.stringify(exported), 'replace-all');
      const restored = await restore.getAdaptiveStore();
      expect(restored.deloadPlans[0]?.id).toBe(plan.id);
      expect(restored.notifications[0]?.dedupeKey).toBe('fatigue-detected:2026-03-01');
      // older backup: strip adaptiveStore — import must still succeed
      const legacy = { ...exported } as Record<string, unknown>;
      delete legacy['adaptiveStore'];
      const restore2 = repo('adaptive-backup-legacy');
      try {
        await restore2.importBundle(JSON.stringify(legacy), 'replace-all');
        expect((await restore2.getAdaptiveStore()).deloadPlans).toHaveLength(0);
      } finally { await restore2.db.delete(); }
    } finally { await source.db.delete(); await restore.db.delete(); }
  });
});
