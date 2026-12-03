import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Goal, Profile } from '@form/contracts';
import { deriveCarbTargetG, todayInTimeZone, validatePlanTargets } from '@form/domain';
import { useForm } from '../context';
import { useAsync } from '../useAsync';
import { Card, PageHeader } from '../components/common';
import { csvEscape, downloadText, fmt, nullableNumber } from '../utils';
import { authConfig, sendMagicLink, session, signOut } from '../lib/auth-client';
import { synchronizeOwnerData } from '../lib/sync-client';

export function SettingsScreen() {
  const { repo, refresh, theme, setTheme, setAnnounce, timezone } = useForm();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [newPlan, setNewPlan] = useState({ effectiveFrom: todayInTimeZone(timezone), kcal: '', proteinG: '', fatG: '', fiberG: '' });
  const [importText, setImportText] = useState('');
  const [legacyText, setLegacyText] = useState('');
  const [preview, setPreview] = useState<string>('');
  const state = useAsync(async () => {
    const [profile, goal, plans, counts, preImportBackup] = await Promise.all([repo.getProfile(), repo.getCurrentGoal(), repo.listPlans(), repo.tableCounts(), repo.getLastPreImportBackup()]);
    return { profile, goal, plans, counts, preImportBackup };
  }, []);
  if (state.loading) return <PageHeader kicker="07 / CONTROL" title="הגדרות ונתונים" subtitle="טוען נתונים…" />;
  if (state.error || !state.data) return <div className="notice danger" role="alert">{state.error ?? 'שגיאת טעינה'}</div>;
  const { profile, goal, plans, counts, preImportBackup } = state.data;

  async function exportJson() {
    const bundle = await repo.exportBundle();
    downloadText(`NIVNE-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(bundle, null, 2));
    setNotice('קובץ גיבוי מלא נוצר');
  }

  async function exportCsv() {
    const entries = await repo.listFoodEntries();
    const stamp = new Date().toISOString().slice(0, 10);
    const rows: Array<Array<string | number>> = [['date','meal','label','quantity','unit','kcal','protein_g','carbs_g','fat_g','fiber_g','deleted']];
    for (const entry of entries) rows.push([entry.localDate, entry.mealType, entry.labelSnapshot, entry.quantity, entry.unit, entry.nutrientSnapshot.kcal ?? '', entry.nutrientSnapshot.proteinG ?? '', entry.nutrientSnapshot.carbG ?? '', entry.nutrientSnapshot.fatG ?? '', entry.nutrientSnapshot.fiberG ?? '', entry.deletedAt ? 1 : 0]);
    downloadText(`NIVNE-food-detail-${stamp}.csv`, rows.map((row) => row.map(csvEscape).join(',')).join('\n'), 'text/csv;charset=utf-8');
    const byDate = new Map<string, typeof entries>();
    for (const entry of entries.filter((item) => item.deletedAt === null)) byDate.set(entry.localDate, [...(byDate.get(entry.localDate) ?? []), entry]);
    const summary: Array<Array<string | number>> = [['date','entries','kcal','protein_g','carbs_g','fat_g','fiber_g','unknown_kcal_entries']];
    for (const [date, dayEntries] of [...byDate.entries()].sort()) {
      const sum = (key: 'kcal' | 'proteinG' | 'carbG' | 'fatG' | 'fiberG') => dayEntries.reduce((acc, entry) => acc + (entry.nutrientSnapshot[key] ?? 0), 0);
      const unknownKcal = dayEntries.filter((entry) => entry.nutrientSnapshot.kcal === null).length;
      summary.push([date, dayEntries.length, `${sum('kcal')}${unknownKcal ? '+' : ''}`, sum('proteinG'), sum('carbG'), sum('fatG'), sum('fiberG'), unknownKcal]);
    }
    downloadText(`NIVNE-food-summary-${stamp}.csv`, summary.map((row) => row.map(csvEscape).join(',')).join('\n'), 'text/csv;charset=utf-8');
    setNotice('נוצרו קובצי CSV מפורט ומסכם');
  }

  async function previewFile(kind: 'export' | 'legacy') {
    setError(''); setNotice(''); setPreview('');
    const text = kind === 'export' ? importText : legacyText;
    if (!text) return setError('יש לבחור קובץ תחילה');
    if (kind === 'export') {
      const result = await repo.previewImport(text);
      if (!result.valid) return setError(result.errors.join('\n'));
      setPreview(JSON.stringify({ counts: result.counts, duplicates: result.duplicates, bytes: result.bytes }, null, 2));
    } else {
      const result = await repo.previewLegacyImport(text);
      if (!result.valid) return setError(result.errors.join('\n'));
      setPreview(JSON.stringify(result.report, null, 2));
    }
  }

  async function applyImport(kind: 'export' | 'legacy', mode: 'merge-skip-duplicates' | 'replace-all') {
    setError(''); setNotice('');
    try {
      const text = kind === 'export' ? importText : legacyText;
      const result = kind === 'export' ? await repo.importBundle(text, mode) : await repo.importLegacy(text, mode);
      downloadText(`NIVNE-pre-import-backup-${Date.now()}.json`, JSON.stringify(result.backup, null, 2));
      refresh();
      setNotice('הייבוא הושלם. גיבוי קודם נשמר מקומית והורדה נוספת נוצרה.');
      setAnnounce('הייבוא הושלם');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'הייבוא נכשל');
    }
  }

  async function restorePreImportBackup() {
    setError(''); setNotice('');
    try {
      if (!preImportBackup) throw new Error('לא נמצא גיבוי קודם');
      await repo.importBundle(JSON.stringify(preImportBackup), 'replace-all');
      refresh();
      setNotice('שוחזר הגיבוי המקומי האחרון שלפני הייבוא');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'השחזור נכשל');
    }
  }

  async function createPlan() {
    setError(''); setNotice('');
    try {
      const kcal = nullableNumber(newPlan.kcal);
      const proteinG = nullableNumber(newPlan.proteinG);
      const fatG = nullableNumber(newPlan.fatG);
      const fiberG = nullableNumber(newPlan.fiberG);
      if (kcal === null || proteinG === null || fatG === null || fiberG === null) throw new Error('יש להזין ערכי תכנית תקינים');
      const carbG = deriveCarbTargetG(kcal, proteinG, fatG);
      const errors = validatePlanTargets({ kcal, proteinG, fatG, carbG });
      if (errors.length) throw new Error(errors.join('; '));
      await repo.createPlanRevision({ effectiveFrom: newPlan.effectiveFrom, kcal, proteinG, fatG, carbG, fiberG, steps: 8000, waterMl: 2500, sleepMinutesMin: 420, sleepMinutesMax: 540, strengthSessionsPerWeek: 4, reason: 'עריכה ידנית בהגדרות', policyVersion: 'form-plan-v1' });
      refresh();
      setNotice('נוצרה גרסת תכנית חדשה. רישומים קודמים לא השתנו.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'לא ניתן לשמור תכנית');
    }
  }

  async function clearAll() {
    if (!window.confirm('למחוק את כל הנתונים המקומיים? יש לייצא גיבוי לפני כן.')) return;
    if (!window.confirm('אישור סופי: כל היומן, המדידות והתכניות במכשיר יימחקו.')) return;
    await repo.clearLocalData();
    refresh();
    location.href = '/onboarding';
  }

  return (
    <div className="stack-lg">
      <PageHeader kicker="07 / CONTROL" title="עוד ושליטה" subtitle="ניווט משני, תכנית, פרטיות, גיבוי ושחזור — בלי לדחוף את הפעולות היומיות." />
      <Card className="more-hub"><h2>מקומות נוספים</h2><div className="more-grid"><Link to="/progress"><strong>התקדמות</strong><span>מגמות ומדדים</span></Link><Link to="/coach"><strong>סקירה</strong><span>ראיות והמלצות</span></Link><Link to="/history"><strong>היסטוריה</strong><span>ביצועי כוח</span></Link><Link to={`/check-in/${todayInTimeZone(timezone)}`}><strong>צ׳ק-אין</strong><span>משקל ותחושה</span></Link><Link to="/profile"><strong>פרופיל</strong><span>זהות מקומית</span></Link></div></Card>
      {error ? <div className="notice danger" role="alert">{error}</div> : null}
      {notice ? <div className="notice">{notice}</div> : null}
      <div className="desktop-two">
        <Card className="settings-section">
          <h2>תכנית ויעדים</h2>
          <p className="card-muted">פרופיל: {profile?.locale} · {profile?.timezone} · יעד {goal ? `${fmt(goal.targetKg, 1)} ק״ג` : '—'}</p>
          {profile && goal ? <ProfileGoalEditor profile={profile} goal={goal} onSaved={() => { refresh(); setNotice('הפרופיל והיעד עודכנו'); }} /> : null}
          <div className="plan-history">{plans.map((plan) => <div className="meal-row" key={plan.id}><div><div className="meal-row-title"><bdi className="num">{fmt(plan.kcal)} קל׳</bdi> החל מ־<bdi className="num">{plan.effectiveFrom}</bdi></div><div className="meal-row-meta">חלבון {fmt(plan.proteinG)} · פחמימות {fmt(plan.carbG, 1)} · שומן {fmt(plan.fatG)} · {plan.reason ?? 'ללא סיבה'}</div></div><span className="pill">גרסה קבועה</span></div>)}</div>
          <h3>גרסת תכנית חדשה</h3>
          <div className="inline-fields"><label className="field"><span>בתוקף מ</span><input className="input" type="date" value={newPlan.effectiveFrom} onChange={(e) => setNewPlan({ ...newPlan, effectiveFrom: e.target.value })} /></label><label className="field"><span>קלוריות</span><input className="input" inputMode="decimal" value={newPlan.kcal} onChange={(e) => setNewPlan({ ...newPlan, kcal: e.target.value })} /></label></div>
          <div className="inline-fields"><label className="field"><span>חלבון</span><input className="input" inputMode="decimal" value={newPlan.proteinG} onChange={(e) => setNewPlan({ ...newPlan, proteinG: e.target.value })} /></label><label className="field"><span>שומן</span><input className="input" inputMode="decimal" value={newPlan.fatG} onChange={(e) => setNewPlan({ ...newPlan, fatG: e.target.value })} /></label></div>
          <label className="field"><span>סיבים</span><input className="input" inputMode="decimal" value={newPlan.fiberG} onChange={(e) => setNewPlan({ ...newPlan, fiberG: e.target.value })} /></label>
          <button className="primary-button" type="button" onClick={() => void createPlan()}>יצירת גרסה חדשה</button>
        </Card>
        <div className="stack">
          <CloudAccountCard />
          <CatalogPackageCard />
          <Card>
            <h2>פרטיות ומראה</h2>
            <p className="card-muted">ברירת המחדל היא מקומית בלבד. חיבור ענן אופציונלי דורש אישור מפורש, אימות בעלים ותצורת שרת; ללא התחברות נשמרת פונקציונליות מקומית מלאה.</p>
            <div className="button-row"><button className="secondary-button" type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>מעבר ל{theme === 'dark' ? 'בהיר' : 'כהה'}</button><button className="secondary-button" type="button" onClick={() => void exportJson()}>ייצוא JSON מלא</button><button className="secondary-button" type="button" onClick={() => void exportCsv()}>CSV מפורט+מסכם</button></div>
            <p className="card-muted">PWA: ההתקנה זמינה לאחר טעינה ראשונה ב־HTTPS/localhost דרך תפריט הדפדפן או “הוסף למסך הבית”. מצב לא מקוון נבדק בגרסת build בלבד.</p>
          </Card>
          <Card>
            <h2>ייבוא ושחזור</h2><p className="card-muted">גיבוי NIVNE מלא כולל גם אימונים. ייבוא גיבוי ישן ללא אימונים שומר על יומן האימונים הקיים.</p>
            <FilePicker label="קובץ גיבוי NIVNE / FORM JSON" onText={setImportText} />
            <div className="button-row"><button className="secondary-button" type="button" onClick={() => void previewFile('export')}>בדיקת ייבוא</button><button className="primary-button" type="button" disabled={!importText} onClick={() => void applyImport('export', 'merge-skip-duplicates')}>מיזוג בטוח</button><button className="danger-button" type="button" disabled={!importText} onClick={() => void applyImport('export', 'replace-all')}>החלפה מלאה</button></div>
            {preImportBackup ? <p className="notice">קיים גיבוי מקומי אחרון מלפני ייבוא. <button className="secondary-button" type="button" onClick={() => void restorePreImportBackup()}>שחזור גיבוי זה</button></p> : null}
            <h3>ייבוא FORM ישן</h3>
            <FilePicker label="קובץ גיבוי legacy" onText={setLegacyText} />
            <div className="button-row"><button className="secondary-button" type="button" onClick={() => void previewFile('legacy')}>בדיקת legacy</button><button className="primary-button" type="button" disabled={!legacyText} onClick={() => void applyImport('legacy', 'merge-skip-duplicates')}>ייבוא מוזג</button></div>
            {preview ? <pre className="import-preview">{preview}</pre> : null}
          </Card>
          <Card>
            <h2>מצב אחסון</h2>
            <pre className="import-preview">{JSON.stringify(counts, null, 2)}</pre>
            <button className="danger-button" type="button" onClick={() => void clearAll()}>מחיקת כל הנתונים המקומיים</button>
          </Card>
        </div>
      </div>
    </div>
  );
}

function CloudAccountCard(){
  const { repo } = useForm();
  const [email,setEmail]=useState('');
  const [status,setStatus]=useState('בודק מצב התחברות…');
  const [signedIn,setSignedIn]=useState(false);
  const [conflicts,setConflicts]=useState<Array<Record<string,unknown>>>([]);
  useEffect(()=>{void (async()=>{
    const row=await session();
    setConflicts(await repo.listSyncConflicts());
    if(row?.accessToken){setSignedIn(true);setStatus(`מחובר כבעלים מאומת בשרת${row.email?`: ${row.email}`:''}`);return;}
    const config=await authConfig();
    setStatus(config.enabled?'לא מחובר. שליחת קישור היא אופציונלית; נתונים לא יסונכרנו בלי התחברות.':'תצורת ענן אינה זמינה בשרת זה; מצב מקומי מלא נשמר.');
  })()},[repo]);
  return <Card>
    <h2>חשבון בעלים וענן</h2>
    <p className="card-muted">{status}</p>
    {signedIn?<div className="button-row"><button className="secondary-button" type="button" onClick={()=>{if(!window.confirm('לסנכרן כעת את הנתונים המקומיים לחשבון הבעלים? לא יישלחו נתונים ללא אישור זה.'))return;void synchronizeOwnerData(repo).then((result)=>setStatus(`סנכרון הושלם: ${result.pushed} פעולות נדחפו, ${result.pulled} רשומות נשלפו, ${result.conflicts} קונפליקטים נשמרו`)).catch((cause: unknown)=>setStatus(cause instanceof Error?cause.message:'הסנכרון נכשל'));}}>סנכרון מפורש עכשיו</button><button className="secondary-button" type="button" onClick={()=>{void signOut().then((result)=>{setSignedIn(false);setStatus(result.remoteRevoked?'ההתחברות נותקה ואומתה בשרת; לא נמחקו נתוני אימון או תזונה.':'האסימון המקומי נמחק מיד, אך ביטול השרת לא אומת; לא נמחקו נתוני אימון או תזונה.');})}}>ניתוק חשבון</button></div>:
    <div className="form-grid"><label className="field"><span>דוא״ל בעלים</span><input className="input" inputMode="email" autoComplete="email" value={email} onChange={(event)=>setEmail(event.target.value)} /></label><button className="secondary-button" type="button" disabled={!email} onClick={()=>void sendMagicLink(email).then(result=>setStatus(result.message))}>שליחת קישור התחברות</button></div>}
    {conflicts.length?<div className="stack"><h3>קונפליקטי סנכרון</h3>{conflicts.map((conflict)=><div className="meal-row" key={String(conflict.key)}><div><div className="meal-row-title">{String(conflict.entityType)} · {String(conflict.entityId)}</div><div className="meal-row-meta">גרסת שרת {String(conflict.remoteVersion)} · נשמר מקומית ללא מחיקה אוטומטית</div></div><div className="button-row"><button className="secondary-button" type="button" onClick={()=>void session().then(async(row)=>{const owner=row?.userId??'00000000-0000-4000-8000-000000000000';await repo.resolveSyncConflict(String(conflict.key),'local',owner,Number(conflict.remoteVersion));setConflicts(await repo.listSyncConflicts());setStatus('הקונפליקט נפתר: השינוי המקומי נשמר ויבוצע מחדש מול גרסת השרת');})}>בחירת השינוי המקומי</button><button className="danger-button" type="button" onClick={()=>void session().then(async(row)=>{if(!window.confirm('לקבל את גרסת השרת ולמחוק את השינוי המקומי הממתין?'))return;const owner=row?.userId??'00000000-0000-4000-8000-000000000000';await repo.resolveSyncConflict(String(conflict.key),'remote',owner,Number(conflict.remoteVersion));setConflicts(await repo.listSyncConflicts());setStatus('הקונפליקט נפתר: התקבלה גרסת השרת');})}>קבלת גרסת השרת</button></div></div>)}</div>:null}
    <p className="card-muted">סנכרון מוצפן-בעלות ושחזור ענן עדיין דורשים השלמה ובדיקת RLS חיה; אין כאן התחברות מדומה.</p>
  </Card>;
}

function CatalogPackageCard(){
 const {repo}=useForm();
 const [text,setText]=useState('');
 const [provider,setProvider]=useState('synthetic');
 const [status,setStatus]=useState('לא הופעלה חבילת קטלוג חיצונית.');
  async function activateBundledUsda(){
   setStatus('מוריד ומפעיל חבילת USDA מקומית; פעולה זו עשויה לקחת זמן במכשירים חלשים.');
   try{
    const response=await fetch('/catalog/usda-fdc-core-2026-01.jsonl.gz');
    if(!response.ok||!response.body)throw new Error('קובץ חבילת USDA לא נמצא או לא נטען');
    const decompressed=response.body.pipeThrough(new DecompressionStream('gzip'));
    const jsonl=await new Response(decompressed).text();
    const result=await repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01');
    setStatus(`הופעלה חבילת USDA: ${result.activated} מזונות; ${result.quarantined} הושלכו להסגר. החבילה נשמרת מקומית ותהיה זמינה לאחר ההפעלה.`);
   }catch(cause){setStatus(cause instanceof Error?`הפעלת USDA נכשלה: ${cause.message}`:'הפעלת USDA נכשלה');}
  }
 return <Card>
  <h2>קטלוג מזון מתוקתק</h2>
  <p className="card-muted">הפעלה מקומית של קובץ JSONL מנורמל בלבד. רשומות לא תקינות נכנסות להסגר, לא נשמרות, וניתן לשחזר את מצב הספק הקודם.</p>
  <label className="file-input field"><span>קובץ קטלוג JSONL מנורמל</span><input type="file" accept=".jsonl,application/x-ndjson" onChange={(event)=>{const file=event.target.files?.[0];if(file)void file.text().then(setText);}} /></label>
  <div className="button-row"><button className="primary-button" type="button" onClick={()=>void activateBundledUsda()}>הפעלת קטלוג USDA מקומי</button><button className="secondary-button" type="button" disabled={!text.trim()} onClick={()=>void repo.activateCatalogPackage(text,`owner-import-${Date.now()}`).then((result)=>setStatus(`הופעלו ${result.activated} מזונות; ${result.quarantined} הושלכו להסגר`)).catch((cause:unknown)=>setStatus(cause instanceof Error?cause.message:'הפעלת הקטלוג נכשלה'))}>הפעלת חבילה</button></div>
  <div className="inline-fields"><label className="field"><span>ספק לשחזור</span><select className="input" value={provider} onChange={(event)=>setProvider(event.target.value)}><option value="synthetic">synthetic</option><option value="usda-fdc">usda-fdc</option><option value="open-food-facts">open-food-facts</option><option value="legacy-import">legacy-import</option></select></label><button className="secondary-button" type="button" onClick={()=>void repo.rollbackCatalogPackage(provider).then((result)=>setStatus(`שוחזרו ${result.restored} רשומות קודמות עבור ${provider}`)).catch((cause:unknown)=>setStatus(cause instanceof Error?cause.message:'השחזור נכשל'))}>שחזור גרסת ספק</button></div>
  <p className="card-muted">{status}</p>
 </Card>;
}


function ProfileGoalEditor({ profile, goal, onSaved }: { profile: Profile; goal: Goal; onSaved: () => void }) {
  const { repo } = useForm();
  const [timezone, setTimezone] = useState(profile.timezone);
  const [unitPreference, setUnitPreference] = useState(profile.unitPreference);
  const [targetKg, setTargetKg] = useState(String(goal.targetKg));
  const [goalStatus, setGoalStatus] = useState(goal.status);
  const [error, setError] = useState('');

  async function save() {
    setError('');
    const target = nullableNumber(targetKg);
    if (target === null || target < 35 || target > 350) return setError('משקל יעד חייב להיות בין 35 ל־350 ק״ג');
    await repo.updateProfile({ timezone, unitPreference });
    await repo.updateGoal({ targetKg: target, status: goalStatus });
    onSaved();
  }

  return (
    <div className="form-grid" style={{ marginBlockEnd: 16 }}>
      <h3>פרופיל ויעד</h3>
      <div className="inline-fields">
        <label className="field"><span>אזור זמן</span><select className="input" value={timezone} onChange={(event) => setTimezone(event.target.value)}><option value="Asia/Jerusalem">Asia/Jerusalem</option><option value="UTC">UTC</option><option value="Europe/London">Europe/London</option><option value="America/New_York">America/New_York</option></select></label>
        <label className="field"><span>יחידות</span><select className="input" value={unitPreference} onChange={(event) => setUnitPreference(event.target.value as 'metric' | 'imperial')}><option value="metric">מטרי</option><option value="imperial">אימפריאלי (שמירת העדפה בלבד ב־P0)</option></select></label>
      </div>
      <div className="inline-fields">
        <label className="field"><span>משקל יעד ק״ג</span><input className="input" inputMode="decimal" value={targetKg} onChange={(event) => setTargetKg(event.target.value)} /></label>
        <label className="field"><span>סטטוס יעד</span><select className="input" value={goalStatus} onChange={(event) => setGoalStatus(event.target.value as typeof goal.status)}><option value="active">פעיל</option><option value="paused">מושהה</option><option value="completed">הושלם</option><option value="archived">בארכיון</option></select></label>
      </div>
      {error ? <div className="notice danger" role="alert">{error}</div> : null}
      <button className="secondary-button" type="button" onClick={() => void save()}>שמירת פרופיל ויעד</button>
    </div>
  );
}

function FilePicker({ label, onText }: { label: string; onText: (text: string) => void }) {
  return <label className="file-input field"><span>{label}</span><input type="file" accept="application/json,.json" onChange={(event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    file.text().then(onText).catch(() => onText(''));
  }} /></label>;
}
