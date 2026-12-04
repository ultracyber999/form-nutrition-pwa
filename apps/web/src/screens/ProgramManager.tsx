import { useState } from 'react';
import type { TrainingProgram, TrainingDay, ExercisePrescription, TemporaryTrainingAdjustment } from '@form/contracts';
import { createProgram, editProgram, duplicateProgram, currentProgramVersion, generateProgramDeloadAdjustment, effectivePrescription, exerciseLibrary, proposePrescriptionProgression, resolveRecoveryContext } from '@form/domain';
import { useForm } from '../context';
import { useAsync } from '../useAsync';
import { Card } from '../components/common';

const WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const LOAD_BASIS_OPTIONS: { value: ExercisePrescription['loadBasis']; label: string }[] = [
  { value: 'external_load', label: 'משקל חיצוני' }, { value: 'per_hand', label: 'בכל יד' }, { value: 'per_side', label: 'לכל צד' },
  { value: 'machine_stack', label: 'מחסנית' }, { value: 'barbell_plates_per_side', label: 'פלטות לכל צד' },
  { value: 'bodyweight', label: 'משקל גוף' }, { value: 'unknown', label: 'לא ידוע' }, { value: 'unknown_cable_basis', label: 'בסיס כבל לא ידוע' }
];
const STRATEGIES: { value: ExercisePrescription['progressionStrategy']; label: string }[] = [
  { value: 'double-progression', label: 'התקדמות כפולה' }, { value: 'load-first', label: 'עומס תחילה' }, { value: 'rep-first', label: 'חזרות תחילה' }, { value: 'manual', label: 'ידנית' }, { value: 'none', label: 'ללא' }
];

function emptyPrescription(ordinal: number): ExercisePrescription {
  return {
    id: crypto.randomUUID(), displayNameHe: 'תרגיל חדש', displayNameEn: null, equipment: '', variant: null,
    loadBasis: 'unknown', loadUnit: 'kg', ordinal, targetSets: 3, repRangeMin: null, repRangeMax: null,
    prescribedLoadValue: null, targetRir: null, restSeconds: null, equipmentIncrementKg: null,
    progressionStrategy: 'double-progression', techniqueNotes: null
  };
}
function emptyDay(ordinal: number): TrainingDay {
  return { id: crypto.randomUUID(), label: `יום ${ordinal}`, preferredWeekday: null, templateId: null, prescriptions: [emptyPrescription(1)], ordinal };
}
function num(value: string): number | null {
  if (value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
function validateDays(days: TrainingDay[]): string | null {
  if (days.length === 0) return 'נדרש לפחות יום אימון אחד';
  for (const day of days) {
    if (!day.label.trim()) return 'לכל יום אימון נדרש שם';
    if (day.prescriptions.length === 0) return `ליום ${day.label} אין תרגילים`;
    for (const rx of day.prescriptions) {
      if (!rx.displayNameHe.trim()) return 'לכל תרגיל נדרש שם עברי';
      if (!Number.isInteger(rx.targetSets) || rx.targetSets < 1 || rx.targetSets > 20) return `יעד סטים ב-${rx.displayNameHe || 'תרגיל'} חייב להיות מספר שלם 1-20`;
      if (rx.repRangeMin !== null && rx.repRangeMax !== null && rx.repRangeMin > rx.repRangeMax) return `טווח חזרות הפוך ב-${rx.displayNameHe}`;
      if (rx.prescribedLoadValue !== null && rx.prescribedLoadValue < 0) return 'משקל לא יכול להיות שלילי';
      if (rx.equipmentIncrementKg !== null && rx.equipmentIncrementKg <= 0) return 'צעד ציוד חייב להיות חיובי';
    }
  }
  return null;
}

// TP-01: complete program editor — every prescription field editable, template import,
// library selection, day/weekday management, validated input, immutable versioning.
export function ProgramManager() {
  const { repo, currentDate, refresh, setAnnounce } = useForm();
  const state = useAsync(async () => ({ store: await repo.getTrainingProgramStore(), templates: await repo.listWorkoutTemplates(), sessions: await repo.listCanonicalWorkouts(), checkins: await repo.listCheckins() }), []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftPhase, setDraftPhase] = useState<TrainingProgram['phase']>('neutral');
  const [draftDays, setDraftDays] = useState<TrainingDay[]>([]);
  const [deloadDraft, setDeloadDraft] = useState<TemporaryTrainingAdjustment | null>(null);
  if (state.loading || !state.data) return null;
  const { store, templates, sessions, checkins } = state.data;
  const recoveryContext = resolveRecoveryContext(checkins, currentDate);
  const activeDeloadOverlay = store.adjustments.some((row) => (row.state === 'active' || row.state === 'scheduled') && row.startDate <= currentDate && row.endDate >= currentDate);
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
    const program = createProgram({ id: crypto.randomUUID(), name: `תוכנית ${store.programs.length + 1}`, trainingDays: [emptyDay(1)], effectiveFromDate: currentDate }, now);
    void persist(program).then(() => startEdit(program));
  }
  function startEdit(program: TrainingProgram) {
    const version = currentProgramVersion(program);
    if (!version) return;
    setEditingId(program.id);
    setDraftName(program.name);
    setDraftPhase(program.phase);
    setDraftDays(structuredClone(version.trainingDays));
  }
  async function saveEdit(program: TrainingProgram) {
    const validationError = validateDays(draftDays);
    if (validationError) { setError(validationError); return; }
    const now = new Date().toISOString();
    const edited = editProgram(program, draftDays.map((day, index) => ({ ...day, ordinal: index + 1, prescriptions: day.prescriptions.map((rx, rxIndex) => ({ ...rx, ordinal: rxIndex + 1 })) })), now, 'manual-edit');
    await persist({ ...edited.program, name: draftName.trim() || program.name, phase: draftPhase, updatedAt: now });
    setEditingId(null);
  }
  function patchDay(dayIndex: number, patch: Partial<TrainingDay>) {
    setDraftDays((rows) => rows.map((row, index) => index === dayIndex ? { ...row, ...patch } : row));
  }
  function patchRx(dayIndex: number, rxIndex: number, patch: Partial<ExercisePrescription>) {
    setDraftDays((rows) => rows.map((day, di) => di !== dayIndex ? day : {
      ...day, prescriptions: day.prescriptions.map((rx, ri) => ri === rxIndex ? { ...rx, ...patch } : rx)
    }));
  }
  function previewDeload(program: TrainingProgram) {
    // TP-07: editable proposal preview before confirmation — nothing persists until
    // the owner explicitly confirms the editable draft.
    const now = new Date().toISOString();
    const endDate = new Date(Date.parse(`${currentDate}T00:00:00Z`) + 6 * 86400000).toISOString().slice(0, 10);
    const adjustment = generateProgramDeloadAdjustment(program, { id: crypto.randomUUID(), startDate: currentDate, endDate }, now);
    if ('error' in adjustment) { setError(adjustment.error); return; }
    setDeloadDraft(adjustment);
  }
  async function confirmDeloadDraft() {
    if (!deloadDraft) return;
    await repo.saveTemporaryAdjustment({ ...deloadDraft, updatedAt: new Date().toISOString() });
    setDeloadDraft(null);
    refresh();
    setAnnounce('שכבת דילואד נשמרה — מוצגת כטיוטה מתוזמנת');
  }

  return (
    <Card>
      <div className="split"><div><p className="route-kicker">PROGRAM</p><h2>תוכנית אימונים</h2></div>
        <button type="button" className="primary-action" disabled={busy} onClick={newProgram}>תוכנית חדשה</button></div>
      {error ? <div className="notice danger" role="alert">{error}</div> : null}
      {active ? <p className="notice" role="status">תוכנית פעילה: {active.name} (גרסה {active.currentVersion}) — עריכה יוצרת גרסה חדשה; ההיסטוריה לעולם אינה משתנה.</p> : <p className="card-muted">אין תוכנית פעילה.</p>}
      {store.programs.filter((row) => !row.deletedAt).map((program) => {
        const version = currentProgramVersion(program);
        const editing = editingId === program.id;
        return (
          <div key={program.id} className="notice" style={{ textAlign: 'start' }}>
            <div className="split"><b>{program.name}</b><span className="pill">{program.state === 'active' ? 'פעילה' : program.state === 'draft' ? 'טיוטה' : 'בארכיון'} · גרסה {program.currentVersion}</span></div>
            {!editing ? <>
              <small className="card-muted">{version?.trainingDays.length ?? 0} ימי אימון · {version?.trainingDays.reduce((sum, day) => sum + day.prescriptions.length, 0) ?? 0} תרגילים · {program.versions.length} גרסאות</small>
              {version?.trainingDays.map((day) => (
                <div key={day.id} style={{ marginBlockStart: 8 }}>
                  <b>{day.label}{day.preferredWeekday !== null ? ` · ${WEEKDAYS[day.preferredWeekday]}` : ''}</b>
                  <ul className="compact-list">
                    {day.prescriptions.map((rx) => {
                      const effective = effectivePrescription(rx, store.adjustments, currentDate, program.id);
                      return (
                        <li key={rx.id}>
                          {rx.displayNameHe}{rx.displayNameEn ? ` (${rx.displayNameEn})` : ''}: <bdi>{effective.targetSets}×{rx.repRangeMin ?? '?'}-{rx.repRangeMax ?? '?'}</bdi>
                          {effective.prescribedLoadValue !== null ? ` · ${effective.prescribedLoadValue} ${rx.loadUnit}` : ' · משקל לא ידוע'}
                          {effective.targetRir !== null ? ` · RIR ${effective.targetRir}` : ''}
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
                <button type="button" disabled={busy} onClick={() => startEdit(program)}>ערוך</button>
                <button type="button" disabled={busy} onClick={() => void persist(duplicateProgram(program, crypto.randomUUID(), new Date().toISOString()))}>שכפל</button>
                {program.state === 'active' ? <button type="button" disabled={busy} onClick={() => previewDeload(program)}>צור שכבת דילואד</button> : null}
              </div>
            </> : (
              <div className="stack" style={{ marginBlockStart: 8 }}>
                <div className="inline-fields">
                  <label className="field"><span>שם התוכנית</span><input className="input" value={draftName} onChange={(e) => setDraftName(e.target.value)} /></label>
                  <label className="field"><span>שלב</span><select className="input" value={draftPhase} onChange={(e) => setDraftPhase(e.target.value as TrainingProgram['phase'])}>
                    {(['neutral', 'cut', 'bulk', 'maintenance', 'deload'] as const).map((phase) => <option key={phase} value={phase}>{phase}</option>)}
                  </select></label>
                </div>
                {draftDays.map((day, dayIndex) => (
                  <div key={day.id} className="notice" style={{ textAlign: 'start' }}>
                    <div className="inline-fields">
                      <label className="field"><span>שם היום</span><input className="input" value={day.label} onChange={(e) => patchDay(dayIndex, { label: e.target.value })} /></label>
                      <label className="field"><span>יום מועדף (אופציונלי)</span><select className="input" value={day.preferredWeekday ?? ''} onChange={(e) => patchDay(dayIndex, { preferredWeekday: e.target.value === '' ? null : Number(e.target.value) })}>
                        <option value="">גמיש</option>
                        {WEEKDAYS.map((label, index) => <option key={index} value={index}>{label}</option>)}
                      </select></label>
                      <button type="button" aria-label="מחק יום" disabled={draftDays.length <= 1} onClick={() => setDraftDays((rows) => rows.filter((_, index) => index !== dayIndex))}>מחק יום</button>
                    </div>
                    {day.prescriptions.map((rx, rxIndex) => (
                      <div key={rx.id} style={{ borderBlockStart: '1px solid var(--border)', paddingBlockStart: 6, marginBlockStart: 6 }}>
                        <div className="inline-fields">
                          <label className="field"><span>תרגיל</span><input className="input" list={`lib-${dayIndex}-${rxIndex}`} value={rx.displayNameHe} onChange={(e) => {
                            const entry = exerciseLibrary.find((row) => row.displayNameHe === e.target.value || row.displayNameEn === e.target.value);
                            patchRx(dayIndex, rxIndex, entry ? { displayNameHe: entry.displayNameHe, displayNameEn: entry.displayNameEn } : { displayNameHe: e.target.value });
                          }} /><datalist id={`lib-${dayIndex}-${rxIndex}`}>{exerciseLibrary.map((entry) => <option key={entry.displayNameHe} value={entry.displayNameHe}>{entry.displayNameEn ?? ''}</option>)}</datalist></label>
                          <label className="field"><span>ציוד</span><input className="input" value={rx.equipment} onChange={(e) => patchRx(dayIndex, rxIndex, { equipment: e.target.value })} /></label>
                          <label className="field"><span>וריאציה</span><input className="input" value={rx.variant ?? ''} onChange={(e) => patchRx(dayIndex, rxIndex, { variant: e.target.value || null })} /></label>
                          <label className="field"><span>סטים</span><input className="input" type="number" min={1} max={20} value={rx.targetSets} onChange={(e) => patchRx(dayIndex, rxIndex, { targetSets: num(e.target.value) ?? rx.targetSets })} /></label>
                          <label className="field"><span>חזרות מינ׳</span><input className="input" type="number" value={rx.repRangeMin ?? ''} onChange={(e) => patchRx(dayIndex, rxIndex, { repRangeMin: num(e.target.value) })} /></label>
                          <label className="field"><span>חזרות מקס׳</span><input className="input" type="number" value={rx.repRangeMax ?? ''} onChange={(e) => patchRx(dayIndex, rxIndex, { repRangeMax: num(e.target.value) })} /></label>
                          <label className="field"><span>משקל</span><input className="input" type="number" step="0.25" value={rx.prescribedLoadValue ?? ''} onChange={(e) => patchRx(dayIndex, rxIndex, { prescribedLoadValue: num(e.target.value) })} /></label>
                          <label className="field"><span>יחידה</span><select className="input" value={rx.loadUnit} onChange={(e) => patchRx(dayIndex, rxIndex, { loadUnit: e.target.value as 'kg' | 'lb' })}><option value="kg">ק״ג</option><option value="lb">lb</option></select></label>
                          <label className="field"><span>בסיס עומס</span><select className="input" value={rx.loadBasis} onChange={(e) => patchRx(dayIndex, rxIndex, { loadBasis: e.target.value as ExercisePrescription['loadBasis'] })}>{LOAD_BASIS_OPTIONS.map((row) => <option key={row.value} value={row.value}>{row.label}</option>)}</select></label>
                          <label className="field"><span>RIR</span><input className="input" type="number" min={0} max={5} value={rx.targetRir ?? ''} onChange={(e) => patchRx(dayIndex, rxIndex, { targetRir: num(e.target.value) })} /></label>
                          <label className="field"><span>צעד ציוד (ק״ג)</span><input className="input" type="number" step="0.25" value={rx.equipmentIncrementKg ?? ''} onChange={(e) => patchRx(dayIndex, rxIndex, { equipmentIncrementKg: num(e.target.value) })} /></label>
                          <label className="field"><span>מנוחה (שנ׳)</span><input className="input" type="number" value={rx.restSeconds ?? ''} onChange={(e) => patchRx(dayIndex, rxIndex, { restSeconds: num(e.target.value) })} /></label>
                          <label className="field"><span>אסטרטגיית התקדמות</span><select className="input" value={rx.progressionStrategy} onChange={(e) => patchRx(dayIndex, rxIndex, { progressionStrategy: e.target.value as ExercisePrescription['progressionStrategy'] })}>{STRATEGIES.map((row) => <option key={row.value} value={row.value}>{row.label}</option>)}</select></label>
                          <button type="button" aria-label="מחק תרגיל" onClick={() => patchDay(dayIndex, { prescriptions: day.prescriptions.filter((_, index) => index !== rxIndex) })}>מחק</button>
                          <button type="button" aria-label="הזז למעלה" disabled={rxIndex === 0} onClick={() => {
                            const rows = [...day.prescriptions];
                            const moved = rows[rxIndex]; const swapped = rows[rxIndex - 1];
                            if (!moved || !swapped) return;
                            rows[rxIndex] = swapped; rows[rxIndex - 1] = moved;
                            patchDay(dayIndex, { prescriptions: rows });
                          }}>↑</button>
                          <button type="button" aria-label="הזז למטה" disabled={rxIndex === day.prescriptions.length - 1} onClick={() => {
                            const rows = [...day.prescriptions];
                            const moved = rows[rxIndex]; const swapped = rows[rxIndex + 1];
                            if (!moved || !swapped) return;
                            rows[rxIndex] = swapped; rows[rxIndex + 1] = moved;
                            patchDay(dayIndex, { prescriptions: rows });
                          }}>↓</button>
                        </div>
                      </div>
                    ))}
                    <div className="row-actions">
                      <button type="button" onClick={() => patchDay(dayIndex, { prescriptions: [...day.prescriptions, emptyPrescription(day.prescriptions.length + 1)] })}>הוסף תרגיל</button>
                    </div>
                  </div>
                ))}
                <div className="row-actions">
                  <button type="button" onClick={() => setDraftDays((rows) => [...rows, emptyDay(rows.length + 1)])}>הוסף יום אימון</button>
                  {templates.length ? <label className="field"><span>יבא מתבנית קיימת</span><select className="input" value="" onChange={(e) => {
                    const template = templates.find((row) => row.id === e.target.value);
                    if (!template) return;
                    const imported: TrainingDay = {
                      id: crypto.randomUUID(), label: template.name, preferredWeekday: null, templateId: template.id, ordinal: draftDays.length + 1,
                      prescriptions: template.exercises.map((exercise, index) => ({
                        ...emptyPrescription(index + 1),
                        displayNameHe: exercise.displayNameHe ?? 'תרגיל',
                        displayNameEn: exercise.displayNameEn ?? null,
                        equipment: exercise.equipment ?? '',
                        loadBasis: exercise.loadBasis ?? 'unknown',
                        loadUnit: exercise.loadUnit ?? 'kg',
                        targetSets: exercise.targetSets ?? 3
                      }))
                    };
                    setDraftDays((rows) => [...rows, imported]);
                  }}><option value="">בחר תבנית…</option>{templates.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label> : null}
                </div>
                <div className="row-actions">
                  <button type="button" className="primary-action" disabled={busy} onClick={() => void saveEdit(program)}>שמור כגרסה חדשה</button>
                  <button type="button" onClick={() => setEditingId(null)}>ביטול עריכה</button>
                </div>
                <small className="card-muted">שמירה יוצרת גרסה {program.currentVersion + 1} — גרסה {program.currentVersion} נשמרת לעולם ללא שינוי, עם כל השיוכים ההיסטוריים.</small>
              </div>
            )}
          </div>
        );
      })}
      {active ? (() => {
        const version = currentProgramVersion(active);
        if (!version) return null;
        const proposals = version.trainingDays.flatMap((day) => day.prescriptions.map((rx) => ({ day, rx, proposal: proposePrescriptionProgression(rx, sessions, { referenceDate: currentDate, phase: active.phase, recoveryEvidenceSufficient: recoveryContext.evidenceSufficient, activeDeload: activeDeloadOverlay }) })));
        const actionable = proposals.filter((row) => row.proposal.kind === 'increase-load');
        if (!proposals.length) return null;
        return (
          <div className="notice" style={{ textAlign: 'start' }}>
            <div className="split"><b>הצעות התקדמות (אישור מפורש בלבד)</b><span className="pill">{actionable.length} להעלאה</span></div>
            <ul className="compact-list">
              {proposals.slice(0, 12).map(({ rx, proposal }) => (
                <li key={rx.id}>
                  {rx.displayNameHe}: {proposal.kind === 'increase-load' ? <bdi>העלאת עומס מוצעת {rx.prescribedLoadValue ?? '?'}→{proposal.proposedLoadValue} {rx.loadUnit}</bdi> : proposal.kind === 'progress-reps' ? 'התקדמות בחזרות בטווח — העומס נשמר' : proposal.kind === 'hold' ? 'ללא שינוי' : proposal.kind === 'blocked' ? `חסום: ${proposal.reasons[0] ?? ''}` : `אין מספיק ראיות — ${proposal.reasons[0] ?? 'הקשר לא ידוע'}`}
                  {proposal.kind === 'increase-load' && proposal.proposedLoadValue !== null ? <button type="button" style={{ marginInlineStart: 8 }} disabled={busy} onClick={() => {
                    // Confirmation writes a new immutable program version — never an in-place edit.
                    const versionNow = currentProgramVersion(active);
                    if (!versionNow) return;
                    const days = structuredClone(versionNow.trainingDays);
                    for (const day of days) {
                      const index = day.prescriptions.findIndex((row) => row.id === rx.id);
                      if (index >= 0) {
                        const current = day.prescriptions[index];
                        if (current) day.prescriptions[index] = { ...current, prescribedLoadValue: proposal.proposedLoadValue };
                      }
                    }
                    void persist(editProgram(active, days, new Date().toISOString(), `progression-confirmed:${rx.id}`).program);
                  }}>אשר העלאה (גרסה חדשה)</button> : null}
                </li>
              ))}
            </ul>
            <small className="card-muted">כל הסטים הכשירים חייבים להשלים את יעד החזרות — לא רק הסט הטוב ביותר. החלטות מבוססות progressionAdvice בלבד; דילואד פעיל חוסם.</small>
          </div>
        );
      })() : null}
      {deloadDraft ? (
        <div className="notice" role="dialog" aria-label="תצוגת דילואד לעריכה" style={{ textAlign: 'start' }}>
          <div className="split"><b>תצוגת דילואד מוצעת — עריכה לפני אישור</b><span className="pill">לא נשמר</span></div>
          <div className="inline-fields">
            <label className="field"><span>התחלה</span><input className="input" type="date" value={deloadDraft.startDate} onChange={(e) => setDeloadDraft({ ...deloadDraft, startDate: e.target.value })} /></label>
            <label className="field"><span>סיום</span><input className="input" type="date" value={deloadDraft.endDate} onChange={(e) => setDeloadDraft({ ...deloadDraft, endDate: e.target.value })} /></label>
          </div>
          <ul className="compact-list">
            {deloadDraft.adjustments.map((row, index) => {
              const program = store.programs.find((item) => item.id === deloadDraft.programId);
              const version = program?.versions.find((item) => item.version === deloadDraft.sourceProgramVersion);
              const source = version?.trainingDays.flatMap((day) => day.prescriptions).find((item) => item.id === row.prescriptionId);
              return (
                <li key={row.prescriptionId}>
                  {source?.displayNameHe ?? row.prescriptionId}: סטים <input className="input" style={{ width: 60, display: 'inline-block' }} type="number" min={1} value={row.targetSets ?? ''} onChange={(e) => {
                    const adjustments = deloadDraft.adjustments.map((item, i) => i === index ? { ...item, targetSets: num(e.target.value) } : item);
                    setDeloadDraft({ ...deloadDraft, adjustments });
                  }} /> משקל <input className="input" style={{ width: 80, display: 'inline-block' }} type="number" step="0.25" value={row.prescribedLoadValue ?? ''} onChange={(e) => {
                    const adjustments = deloadDraft.adjustments.map((item, i) => i === index ? { ...item, prescribedLoadValue: num(e.target.value) } : item);
                    setDeloadDraft({ ...deloadDraft, adjustments });
                  }} /> {source?.loadUnit ?? ''} · RIR <input className="input" style={{ width: 52, display: 'inline-block' }} type="number" min={0} max={6} value={row.targetRir ?? ''} onChange={(e) => {
                    const adjustments = deloadDraft.adjustments.map((item, i) => i === index ? { ...item, targetRir: num(e.target.value) } : item);
                    setDeloadDraft({ ...deloadDraft, adjustments });
                  }} />
                  {source ? <small className="card-muted"> (מקור: {source.targetSets}× · {source.prescribedLoadValue ?? '?'} {source.loadUnit})</small> : null}
                </li>
              );
            })}
          </ul>
          <div className="row-actions">
            <button type="button" className="primary-action" disabled={busy} onClick={() => void confirmDeloadDraft()}>אשר ושמור שכבת דילואד</button>
            <button type="button" onClick={() => setDeloadDraft(null)}>בטל טיוטה</button>
          </div>
          <small className="card-muted">התוכנית המקורית (גרסה {deloadDraft.sourceProgramVersion}) נשמרת ללא שינוי; השכבה זמנית בלבד. עומסים של תרגילים עם סמנטיקת ציוד לא ידועה אינם מופחתים אוטומטית.</small>
        </div>
      ) : null}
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
