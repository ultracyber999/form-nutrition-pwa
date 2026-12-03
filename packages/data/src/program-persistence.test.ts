import { describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { FormDatabase } from './db';
import { FormRepository } from './repository';
import { stableUuid } from '@form/domain';

const repo = (name: string) => new FormRepository(new FormDatabase(`form-test-${name}`), () => new Date('2026-03-01T10:00:00Z'));

const NOW = '2026-03-01T10:00:00Z';
const program = {
  id: stableUuid('pp-1'), name: 'PPL', state: 'active' as const, phase: 'neutral' as const, ownerGoalNote: null, currentVersion: 1,
  versions: [{ version: 1, trainingDays: [{ id: stableUuid('ppd-1'), label: 'Push', preferredWeekday: null, templateId: null, ordinal: 1, prescriptions: [{
    id: stableUuid('pprx-1'), displayNameHe: 'לחיצה', displayNameEn: 'Bench', equipment: 'barbell', variant: 'flat', loadBasis: 'external_load' as const, loadUnit: 'kg' as const,
    ordinal: 1, targetSets: 4, repRangeMin: 6, repRangeMax: 10, prescribedLoadValue: 100, targetRir: 2, restSeconds: 180, equipmentIncrementKg: 2.5, progressionStrategy: 'double-progression' as const, techniqueNotes: null
  }] }], createdAt: NOW, changeNote: 'initial' }],
  effectiveFromDate: null, createdAt: NOW, updatedAt: NOW, deletedAt: null
};

describe('training program persistence — backup/restore acceptance', () => {
  it('programs, versions, assignments and adjustments survive export/import roundtrip exactly', async () => {
    const a = repo('prog-exp');
    try {
      await a.saveTrainingProgram(program);
      await a.saveProgramAssignment({ id: stableUuid('pa-1'), programId: program.id, programVersion: 1, trainingDayId: null, canonicalSessionId: null, localDate: '2026-03-02', executionState: 'planned', createdAt: NOW, updatedAt: NOW });
      await a.saveTemporaryAdjustment({ id: stableUuid('padj-1'), programId: program.id, sourceProgramVersion: 1, kind: 'deload', startDate: '2026-03-03', endDate: '2026-03-09', adjustments: [], state: 'scheduled', createdAt: NOW, updatedAt: NOW });
      const bundle = await a.exportBundle();
      expect(bundle.trainingProgramStore?.programs.length).toBe(1);
      const serialized = JSON.stringify(bundle);
      const b = repo('prog-imp');
      try {
        await b.importBundle(serialized, 'replace-all');
        const restored = await b.getTrainingProgramStore();
        expect(restored.programs[0]?.name).toBe('PPL');
        expect(restored.programs[0]?.versions[0]?.trainingDays[0]?.prescriptions[0]?.targetSets).toBe(4);
        expect(restored.assignments.length).toBe(1);
        expect(restored.adjustments.length).toBe(1);
        expect(restored.activeProgramId).toBe(program.id);
      } finally { await b.db.delete(); }
    } finally { await a.db.delete(); }
  });

  it('activating one program supersedes; archiving the active one clears active state — exactly one active', async () => {
    const r = repo('prog-active');
    try {
      await r.saveTrainingProgram(program);
      const second = { ...program, id: stableUuid('pp-2'), name: 'UpperLower' };
      await r.saveTrainingProgram(second);
      const store = await r.getTrainingProgramStore();
      expect(store.activeProgramId).toBe(second.id);
      await r.saveTrainingProgram({ ...second, state: 'archived' });
      expect((await r.getTrainingProgramStore()).activeProgramId).toBeNull();
    } finally { await r.db.delete(); }
  });
});
