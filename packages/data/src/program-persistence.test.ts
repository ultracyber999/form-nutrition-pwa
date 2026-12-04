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
      await a.saveProgramAssignment({ id: stableUuid('pa-1'), programId: program.id, programVersion: 1, trainingDayId: null, canonicalSessionId: null, localDate: '2026-03-02', executionState: 'planned', capturedPhase: null, prescriptionSnapshot: null, createdAt: NOW, updatedAt: NOW });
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

describe('TP-06 persistence invariants', () => {
  it('activation atomically archives the previously active program — exactly one active in actual states', async () => {
    const r = repo('tp06-atomic');
    try {
      await r.saveTrainingProgram(program);
      const second = { ...program, id: stableUuid('pp-atomic-2'), name: 'Second', versions: program.versions };
      await r.saveTrainingProgram({ ...second, state: 'active' as const });
      const store = await r.getTrainingProgramStore();
      const actives = store.programs.filter((row) => row.state === 'active');
      expect(actives.length).toBe(1);
      expect(actives[0]?.id).toBe(second.id);
      expect(store.programs.find((row) => row.id === program.id)?.state).toBe('archived');
    } finally { await r.db.delete(); }
  });
  it('historical version mutation is rejected; version removal is rejected', async () => {
    const r = repo('tp06-immutable');
    try {
      await r.saveTrainingProgram(program);
      const mutated = structuredClone(program);
      mutated.versions[0]!.trainingDays[0]!.prescriptions[0]!.targetSets = 5;
      await expect(r.saveTrainingProgram(mutated)).rejects.toThrow(/immutable/);
      const removed = { ...program, versions: [] };
      await expect(r.saveTrainingProgram(removed as typeof program)).rejects.toThrow();
    } finally { await r.db.delete(); }
  });
  it('currentVersion must reference an existing version', async () => {
    const r = repo('tp06-versionref');
    try {
      await expect(r.saveTrainingProgram({ ...program, currentVersion: 99 })).rejects.toThrow(/currentVersion/);
    } finally { await r.db.delete(); }
  });
  it('stale-tab conflict rejection via expectedUpdatedAt', async () => {
    const r = repo('tp06-stale');
    try {
      await r.saveTrainingProgram(program);
      await r.saveTrainingProgram({ ...program, name: 'Renamed', updatedAt: '2026-03-01T11:00:00Z' });
      await expect(r.saveTrainingProgram({ ...program, name: 'StaleWrite' }, NOW)).rejects.toThrow(/changed since/);
    } finally { await r.db.delete(); }
  });
  it('assignment association validation: missing version/day rejected; duplicate session idempotency enforced', async () => {
    const r = repo('tp06-assoc');
    try {
      await r.saveTrainingProgram(program);
      const dayId = program.versions[0]!.trainingDays[0]!.id;
      await expect(r.saveProgramAssignment({ id: stableUuid('pa-bad1'), programId: program.id, programVersion: 99, trainingDayId: dayId, canonicalSessionId: null, localDate: '2026-03-02', executionState: 'planned', capturedPhase: null, prescriptionSnapshot: null, createdAt: NOW, updatedAt: NOW })).rejects.toThrow(/version/);
      await expect(r.saveProgramAssignment({ id: stableUuid('pa-bad2'), programId: program.id, programVersion: 1, trainingDayId: stableUuid('nonexistent-day'), canonicalSessionId: null, localDate: '2026-03-02', executionState: 'planned', capturedPhase: null, prescriptionSnapshot: null, createdAt: NOW, updatedAt: NOW })).rejects.toThrow(/day/);
      await r.saveProgramAssignment({ id: stableUuid('pa-ok'), programId: program.id, programVersion: 1, trainingDayId: dayId, canonicalSessionId: stableUuid('sess-1'), localDate: '2026-03-02', executionState: 'started', capturedPhase: null, prescriptionSnapshot: null, createdAt: NOW, updatedAt: NOW });
      await expect(r.saveProgramAssignment({ id: stableUuid('pa-dup'), programId: program.id, programVersion: 1, trainingDayId: dayId, canonicalSessionId: stableUuid('sess-1'), localDate: '2026-03-02', executionState: 'completed', capturedPhase: null, prescriptionSnapshot: null, createdAt: NOW, updatedAt: NOW })).rejects.toThrow(/already exists/);
    } finally { await r.db.delete(); }
  });
  it('backup import rejects multiple-active corruption atomically', async () => {
    const a = repo('tp06-exp');
    try {
      await a.saveTrainingProgram(program);
      const bundle = await a.exportBundle();
      const parsed = JSON.parse(JSON.stringify(bundle)) as typeof bundle;
      const corruptStore = parsed.trainingProgramStore;
      const firstProgram = corruptStore?.programs[0];
      if (!corruptStore || !firstProgram) throw new Error('test setup: missing program store');
      const second = structuredClone(firstProgram);
      second.id = stableUuid('pp-corrupt');
      second.state = 'active';
      corruptStore.programs.push(second);
      const b = repo('tp06-imp-corrupt');
      try {
        await expect(b.importBundle(JSON.stringify(parsed), 'replace-all')).rejects.toThrow(/multiple active/);
        expect((await b.getTrainingProgramStore()).programs.length).toBe(0);
      } finally { await b.db.delete(); }
    } finally { await a.db.delete(); }
  });
});
