import { useState } from 'react';
import type { TrainingProgram, TrainingDay, ExercisePrescription, TemporaryTrainingAdjustment } from '@form/contracts';
import { createProgram, editProgram, duplicateProgram, currentProgramVersion, generateProgramDeloadAdjustment, effectivePrescription } from '@form/domain';
import { useForm } from '../context';
import { useAsync } from '../useAsync';
import { Card } from '../components/common';

// Program management surface: creation from prescriptions, immutable versioning,
// activation/archival, duplication, deload overlay generation. Hebrew RTL, compact.
export function ProgramManager() {
  const { repo, currentDate, refresh, setAnnounce } = useForm();
  const state = useAsync(() => repo.getTrainingProgramStore(), []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (state.loading || !state.data) return null;
  const store = state.data;
  const active = store.programs.find((row) => row.id === store.activeProgramId) ?? null;

  async function persist(program: TrainingProgram) {
    setBusy(true); setError('');
    try {
      await repo.saveTrainingProgram(program);
      refresh();
      setAnnounce('התוכנית נשמרה');
    } catch (e) { setError(e instanceof Error ? e.message : 'שמירה נכשלה'); }
    finally { setBusy(false); }
  }

  function newProgram() {
    const now = new Date().toISOString();
    const prescription: ExercisePrescription = {
      id: crypto.randomUUID(), displayNameHe: 'תרגיל ראשון', displayNameEn: null, equipment: '', variant: null,
      loadBasis: 'unknown', loadUnit: 'kg', ordinal: 1, targetSets: 3, repRangeMin: null, repRangeMax: null,
      prescribedLoadValue: null, targetRir: null, restSeconds: null, equipmentIncrementKg: null,
      progressionStrategy: 'double-progression', techniqueNotes: null
    };
    const trainingDay: TrainingDay = { id: crypto.randomUUID(), label: 'יום א׳', preferredWeekday: null, templateId: null, prescriptions: [prescription], ordinal: 1 };
    const program = createProgram({ id: crypto.randomUUID(), name: `תוכנית ${store.programs.length + 1}`, trainingDays: [trainingDay], effectiveFromDate: currentDate }, now);
    void persist(program);
  }

  async function confirmDeload(program: TrainingProgram) {
    const now = new Date().toISOString();
    const startDate = currentDate;
    const endDate = new Date(Date.parse(`${currentDate}T00:00:00Z`) + 6 * 86400000).toISOString().slice(0, 10);
    const adjustment = generateProgramDeloadAdjustment(program, { id: crypto.randomUUID(), startDate, endDate }, now);
    if ('error' in adjustment) { setError(adjustment.error); return; }
    await repo.saveTemporaryAdjustment(adjustment);
    refresh();
    setAnnounce('שכבת דילואד נוצרה — מוצגת כטיוטה מתוזמנת');
  }

  return (
    <Card>
      <div className="split"><div><p className="route-kicker">PROGRAM</p><h2>תוכנית אימונים</h2></div>
        <button type="button" className="primary-action" disabled={busy} onClick={newProgram}>תוכנית חדשה</button></div>
      {error ? <div className="notice danger" role="alert">{error}</div> : null}
      {active ? <p className="notice" role="status">תוכנית פעילה: {active.name} (גרסה {active.currentVersion}) — עריכה יוצרת גרסה חדשה; ההיסטוריה לעולם אינה משתנה.</p> : <p className="card-muted">אין תוכנית פעילה. ניתן ליצור תוכנית או להשתמש בהצעות זמניות מבוססות-היסטוריה (מסומנות כהערכה זמנית).</p>}
      {store.programs.filter((row) => !row.deletedAt).map((program) => {
        const version = currentProgramVersion(program);
        return (
          <div key={program.id} className="notice" style={{ textAlign: 'start' }}>
            <div className="split"><b>{program.name}</b><span className="pill">{program.state === 'active' ? 'פעילה' : program.state === 'draft' ? 'טיוטה' : 'בארכיון'} · גרסה {program.currentVersion}</span></div>
            <small className="card-muted">{version?.trainingDays.length ?? 0} ימי אימון · {version?.trainingDays.reduce((sum, day) => sum + day.prescriptions.length, 0) ?? 0} תרגילים · {program.versions.length} גרסאות</small>
            {version?.trainingDays.map((day) => (
              <div key={day.id} style={{ marginBlockStart: 8 }}>
                <b>{day.label}</b>
                <ul className="compact-list">
                  {day.prescriptions.map((prescription) => {
                    const effective = effectivePrescription(prescription, store.adjustments, currentDate);
                    return (
                      <li key={prescription.id}>
                        {prescription.displayNameHe}{prescription.displayNameEn ? ` (${prescription.displayNameEn})` : ''}: <bdi>{effective.targetSets}×{prescription.repRangeMin ?? '?'}-{prescription.repRangeMax ?? '?'}</bdi>
                        {effective.prescribedLoadValue !== null ? ` · ${effective.prescribedLoadValue} ${prescription.loadUnit}` : ' · משקל לא ידוע'}
                        {effective.overlaid ? ' · שכבת דילואד פעילה' : ''}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            <div className="row-actions">
              {program.state !== 'active' ? <button type="button" disabled={busy} onClick={() => void persist({ ...program, state: 'active', updatedAt: new Date().toISOString() })}>הפעל</button> : null}
              {program.state === 'active' ? <button type="button" disabled={busy} onClick={() => void persist({ ...program, state: 'archived', updatedAt: new Date().toISOString() })}>ארכב</button> : null}
              <button type="button" disabled={busy} onClick={() => void persist(duplicateProgram(program, crypto.randomUUID(), new Date().toISOString()))}>שכפל</button>
              {program.state === 'active' ? <button type="button" disabled={busy} onClick={() => void confirmDeload(program)}>צור שכבת דילואד</button> : null}
              <button type="button" disabled={busy} onClick={() => {
                // Exercise addition demonstrates immutable versioning: edit creates version+1.
                const versionNow = currentProgramVersion(program);
                if (!versionNow) return;
                const days = structuredClone(versionNow.trainingDays);
                const first = days[0];
                if (!first) return;
                first.prescriptions.push({
                  id: crypto.randomUUID(), displayNameHe: 'תרגיל חדש', displayNameEn: null, equipment: '', variant: null,
                  loadBasis: 'unknown', loadUnit: 'kg', ordinal: first.prescriptions.length + 1, targetSets: 3,
                  repRangeMin: null, repRangeMax: null, prescribedLoadValue: null, targetRir: null, restSeconds: null,
                  equipmentIncrementKg: null, progressionStrategy: 'double-progression', techniqueNotes: null
                });
                const edited = editProgram(program, days, new Date().toISOString(), 'exercise-added');
                void persist(edited.program);
              }}>הוסף תרגיל (גרסה חדשה)</button>
            </div>
          </div>
        );
      })}
      {store.adjustments.filter((row) => row.state === 'scheduled' || row.state === 'active').map((adjustment) => (
        <div key={adjustment.id} className="notice" role="status">
          <div className="split"><span>שכבת דילואד {adjustment.state === 'active' ? 'פעילה' : 'מתוזמנת'}: <bdi>{adjustment.startDate}→{adjustment.endDate}</bdi> (מקור גרסה {adjustment.sourceProgramVersion} — התוכנית לא שונתה)</span>
          <span className="row-actions">
            {adjustment.state === 'scheduled' ? <button type="button" onClick={() => void repo.saveTemporaryAdjustment({ ...adjustment, state: 'active', updatedAt: new Date().toISOString() }).then(refresh)}>הפעל</button> : null}
            <button type="button" onClick={() => void repo.saveTemporaryAdjustment({ ...adjustment, state: 'cancelled', updatedAt: new Date().toISOString() }).then(refresh)}>בטל</button>
            {adjustment.state === 'active' ? <button type="button" onClick={() => void repo.saveTemporaryAdjustment({ ...adjustment, state: 'completed', updatedAt: new Date().toISOString() }).then(refresh)}>סיים</button> : null}
          </span></div>
        </div>
      ))}
    </Card>
  );
}
