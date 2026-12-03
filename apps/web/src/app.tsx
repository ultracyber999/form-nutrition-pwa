import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Suspense, lazy, useEffect, useRef, type ReactElement } from 'react';
import { useForm } from './context';
import { Brand } from './components/Brand';
import { AppShell } from './components/AppShell';
const OnboardingScreen=lazy(()=>import('./screens/Onboarding').then(m=>({default:m.OnboardingScreen})));
const TodayScreen=lazy(()=>import('./screens/Today').then(m=>({default:m.TodayScreen})));
const NutritionScreen=lazy(()=>import('./screens/Nutrition').then(m=>({default:m.NutritionScreen})));
const ProgressScreen=lazy(()=>import('./screens/Progress').then(m=>({default:m.ProgressScreen})));
const CheckInScreen=lazy(()=>import('./screens/CheckIn').then(m=>({default:m.CheckInScreen})));
const CoachScreen=lazy(()=>import('./screens/Coach').then(m=>({default:m.CoachScreen})));
const HistoryScreen=lazy(()=>import('./screens/History').then(m=>({default:m.HistoryScreen})));
const IdentityScreen=lazy(()=>import('./screens/Identity').then(m=>({default:m.IdentityScreen})));
const TrainingScreen=lazy(()=>import('./screens/Training').then(m=>({default:m.TrainingScreen})));
const LiveScreen=lazy(()=>import('./screens/Live').then(m=>({default:m.LiveScreen})));
const SettingsScreen=lazy(()=>import('./screens/Settings').then(m=>({default:m.SettingsScreen})));

export function App() {
  const { ready, needsOnboarding, announce, storageError } = useForm();
  const location = useLocation();
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, [location.pathname]);

  if (!ready) {
    return <main className="boot" aria-live="polite"><Brand tagline /><p>טוען נתונים…</p></main>;
  }

  const shell = (element: ReactElement) => <AppShell headingRef={headingRef}>{element}</AppShell>;

  return (
    <>
      <div className="sr-only" aria-live="polite">{announce}</div>
      {storageError ? <div className="notice danger storage-error" role="alert">{storageError}</div> : null}
      <Suspense fallback={<main className="boot" aria-live="polite"><p>טוען מסך…</p></main>}><Routes>
        <Route path="/onboarding" element={<OnboardingScreen />} />
        <Route path="/today" element={needsOnboarding ? <Navigate to="/onboarding" replace /> : shell(<TodayScreen />)} />
        <Route path="/nutrition/:date" element={needsOnboarding ? <Navigate to="/onboarding" replace /> : shell(<NutritionScreen />)} />
        <Route path="/training" element={needsOnboarding ? <Navigate to="/onboarding" replace /> : shell(<TrainingScreen />)} />
        <Route path="/live" element={needsOnboarding ? <Navigate to="/onboarding" replace /> : shell(<LiveScreen />)} />
        <Route path="/history" element={needsOnboarding ? <Navigate to="/onboarding" replace /> : shell(<HistoryScreen />)} />
        <Route path="/profile" element={needsOnboarding ? <Navigate to="/onboarding" replace /> : shell(<IdentityScreen />)} />
        <Route path="/progress" element={needsOnboarding ? <Navigate to="/onboarding" replace /> : shell(<ProgressScreen />)} />
        <Route path="/check-in/:date" element={needsOnboarding ? <Navigate to="/onboarding" replace /> : shell(<CheckInScreen />)} />
        <Route path="/coach" element={needsOnboarding ? <Navigate to="/onboarding" replace /> : shell(<CoachScreen />)} />
        <Route path="/settings" element={needsOnboarding ? <Navigate to="/onboarding" replace /> : shell(<SettingsScreen />)} />
        <Route path="*" element={<Navigate to={needsOnboarding ? '/onboarding' : '/today'} replace />} />
      </Routes></Suspense>
    </>
  );
}
