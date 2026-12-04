# NIVNE — Premium Design Engineering Handoff

Generated: 2026-12-04 · Frozen functional baseline commit: see `git rev-parse HEAD` at branch `nivne/adaptive-training-intelligence` (Gate A completion commit — verify against `docs/evidence/` final CI log).

## 1. Mission for the design agent

Execute Gate B of `docs/directives/pe-closure-gates.txt`: premium visual refinement of the existing interface **without changing authoritative calculations, persistence semantics or recommendation policies**. You own pixels, typography, spacing, hierarchy, interaction feedback and accessibility. You do NOT own numbers.

## 2. Application architecture and route map

React 18 + Vite + TypeScript PWA, Hebrew RTL (`dir="rtl"`), local-first (Dexie/IndexedDB), no backend in the static artifact.

| Route | Screen file | Purpose |
|---|---|---|
| `/today` | `apps/web/src/screens/Today.tsx` | Daily hub: nutrition macro overview, next action, next planned workout |
| `/nutrition/:date` | `screens/Nutrition.tsx` | Food diary, fast logging, recipes, adaptive review card |
| `/training` | `screens/Training.tsx` | Active program hierarchy, rotation |
| `/live` | `screens/Live.tsx` | Active workout — one-handed athlete workflow |
| `/progress` | `screens/Progress.tsx` | Performance Lab, weight/waist trends, adherence |
| `/coach` | `screens/Coach.tsx` | Nutrition coach + assistant |
| `/history` | `screens/History.tsx` | Workout history |
| `/check-in/:date` | `screens/CheckIn.tsx` | Daily check-in |
| `/profile` | `screens/Identity.tsx` | Profile |
| `/settings` | `screens/Settings.tsx` | Privacy, backup, data management |
| `/onboarding` | `screens/Onboarding.tsx` | First-run setup |

Shared shell: `components/AppShell.tsx` (nav), `components/common.tsx` (Card, PageHeader, MetricTile, EmptyState, DateNavigator, MacroBar). Program management: `screens/ProgramManager.tsx`. Performance Lab: `components/PerformanceLab.tsx`. Nutrition review: `components/NutritionReviewCard.tsx`.

## 3. Design tokens (current — incomplete, part of your job)

Palette is largely hardcoded in `apps/web/src/styles.css` (~805 lines). Established brand tokens:

- Dark: canvas `#121411`, surface `#1B1E19`, elevated `#252A21`, border `#41463C`, text `#F6F7F2`, secondary `#B0B6A8`, accent `#D5F955`.
- Light (`:root[data-theme='light']` overrides exist): canvas `#EEEFE8`, surface `#FFFFFF`, elevated `#E5E8DE`, border `#BFC5B6`, text `#171A15`, secondary `#555F50`, accent `#416119`.
- Existing vars: `--space-1..6`, `--radius-card-premium`, `--ring-surface`, `--mobile-nav-height`.
- Brand: "NIVNE — BUILT FROM WITHIN." Do not redesign the brand.

## 4. Authoritative calculation boundaries — DO NOT MODIFY

These modules produce the numbers. The design pass must consume their typed outputs verbatim:

- `packages/domain/src/canonicalTraining.ts` — `canonicalWorkoutMetrics`, `normalizeLoadKg`, load semantics (bar mass, per-hand/per-side, machine stack, lb/kg).
- `packages/domain/src/exerciseLab.ts` — `exerciseLabSeries` (volume exact/counted/estimated, RIR, estimated 1RM, set-level comparisons), `exerciseWeekHeatmap`.
- `packages/domain/src/adaptiveCoordinator.ts` — `coordinatedAdaptiveRecommendations` (single recommendation authority).
- `packages/domain/src/adaptiveTraining.ts` — baselines, unified decisions, deload engine.
- `packages/domain/src/trainingProgram.ts` — programs, progression proposals, deload overlays.
- `packages/domain/src/nutritionIntelligence.ts` — `adaptiveNutritionReview` (`nutrition-review-v1`), adherence evidence.
- `packages/domain/src/analytics.ts` — `resolveDateRange` authoritative date-range resolver.
- `packages/data/src/repository.ts` — all persistence, atomic transactions.

Protected files (must not be modified in the design pass): everything under `packages/domain/`, `packages/data/`, `packages/contracts/`, all `*.test.ts`, `public/sw.js`, and the logic (non-style) sections of screen components. You may restyle chart SVG structure minimally but never change what the coordinates mean.

## 5. Chart data contracts

- Charts use **elapsed-calendar-time x-coordinates** (`timeScaleX` in PerformanceLab) — never index spacing. Irregular gaps are honest.
- Volume bars are discrete, never smoothed lines; incomplete coverage renders at reduced opacity with "known subtotal" labeling.
- RIR charts preserve unknown as gaps — no interpolation.
- Estimated 1RM must always carry the "estimate, not measurement" label.
- Heatmap cells: week-over-week basis vs last-available basis are visually distinct (`.hm-last-available` hook exists).
- Volume load is never labeled strength; repetition-improvement percentages never labeled strength gain.

## 6. Current interaction workflows

- Live workout: exercise picker drawer → per-set composer (`#live-input`) → confirm (`אשר ושמור`) → finish (`סיימתי`). Captured prescription targets immutable mid-workout.
- Nutrition: conversational logging + portion confirmation; adaptive review card with explicit confirmation creating new plan versions.
- Deload: detection banner → preview → confirm (atomic) → overlay execution → reassessment.

## 7. Known visual limitations (start here)

- Typography scale is ad-hoc; numeric alignment not consistently tabular.
- Spacing rhythm inconsistent between screens; card density high in Progress.
- Overview chart lacks axis polish; heatmap horizontal scroll on mobile is functional but crude.
- Light theme is a partial override set, not an independently polished theme.
- Loading/empty/error states inconsistent; no unified skeleton system.
- Chart tooltips rely on SVG `<title>` — not touch-friendly.

## 8. Accessibility requirements (regression-gated)

- Hebrew RTL throughout; `<bdi>` isolation for mixed-direction numerals.
- Every chart has `role="img"` + aria-label and a text/table alternative.
- Color is never the sole carrier of meaning (heatmap has symbols + sr-only labels).
- Tap targets ≥ 44px; focus visibility; reduced-motion respect.
- Existing axe/matrix evidence: `docs/evidence/` visual matrices.

## 9. Performance budgets

- p50 interaction < 100ms for primary logging actions; PWA first paint target on mid-tier mobile < 2.5s local.
- Do not introduce runtime dependencies without owner approval; no external fonts that break offline operation (system font stack currently).

## 10. Regression commands (must stay green)

```
export PATH=/home/ubuntu/.nvm/versions/node/v24.22.2/bin:$PATH
pnpm run ci                       # full gate: lint, typecheck, all tests, browser catalog validation
pnpm --filter web build           # production build
node scripts/validate-program-journeys.mjs   # real-browser workflow journeys
node scripts/validate-acceptance-matrix.mjs  # acceptance matrix structure
```

## 11. Gate B acceptance criteria (from docs/directives/pe-closure-gates.txt)

Unified typography/spacing/semantic colors/controls/feedback; independently polished dark AND light themes; Performance Lab visual hierarchy (dominant overall graph → KPI summary → weekly comparison → exercise cards → sparklines → expandable detail → heatmap/muscle coverage → insights); per-screen refinement of Today/Nutrition/Training/Live/Progress/Coach/Settings; before/after screenshots in both themes on the viewport matrix incl. populated/empty/insufficient-data states; documented defects found and corrected — zero overflow is NOT proof of premium quality.

## 12. Synthetic data and screenshots

Representative seeded datasets: the browser harness (`scripts/serve-production.mjs` + `/test-utils.js`) seeds canonical workouts, nutrition entries, measurements. Screenshots of primary screens in both themes: `docs/handoff/screenshots/` (captured from the frozen baseline build).
