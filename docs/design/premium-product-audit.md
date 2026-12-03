# NIVNE premium product audit — baseline `d62c8825`

## Method

Every application route was reviewed in source and regenerated from the exact Local Beta production build before implementation: Onboarding, Today, Nutrition, Training, Live, History, Profile, Progress, Check-in, Coach and Settings. Baseline captures cover 320/375/390/430/768/1440 widths in dark and light themes. Automated tests were not treated as UX acceptance.

## Prioritized product-design matrix

| Priority | Route/system | Baseline finding | Product impact | Planned correction |
|---|---|---|---|---|
| P0 | Coach, Settings, Progress, Check-in | Document-level horizontal overflow at 320px; Coach/Settings also overflow at 375px. Coach tables are clipped instead of readable. | Core content becomes inaccessible on iPhone-class devices. | Constrain grid/flex children, table wrappers, form grids and cards; verify zero document overflow at every required width. |
| P0 | Mobile navigation | Six crowded bottom destinations plus a separate quick-add control; Progress competes with primary daily actions; secondary destinations lack a coherent “More” model. | Wayfinding feels dense and the most frequent actions do not have enough tactile space. | Consolidate bottom navigation to Today/Fuel/Training/Live/More and expose Progress, Coach, History, Check-in, Profile and Settings through a clear More hub. |
| P0 | Today | Primary actions sit below the nutrition visualization; profile/history links create secondary clutter before the command-center content. No direct start/resume workout action. | The first screen is informative but not sufficiently action-oriented. | Move primary food/workout/check-in actions into a compact command strip, reduce redundant links, preserve honest data/missing states. |
| P0 | Live | Active session exposes revision/internal terminology; exercise creation is embedded as an ordinary card in the conversation; no compact current-set strip or previous comparable-set context; rest/session progress lacks visual hierarchy. | The signature chat workflow feels technical rather than athletic and requires unnecessary scanning. | Make session status human, add elapsed/sets/rest indicators, collapsible exercise drawer, compact set/history context and clearer proposal/undo actions. |
| P0 | Fuel capture | Seven capture modes carry similar visual weight; disabled/provider modes interrupt local-first capture; quantity adjustment is manual-only; existing entries are a flat list with always-visible edit controls. | Fast repeat logging is harder than necessary and advanced features create clutter. | Create a primary local capture rail, horizontally scrollable compact mode pills, quantity chips, grouped meal entries and quieter advanced/provider modes. |
| P1 | Settings | A long undifferentiated operational page mixes identity, plans, sync, backup and destructive recovery. Inputs overflow at narrow widths. | High cognitive load and increased risk around destructive actions. | Convert the top into a control-center hub, tighten sections/forms and visually separate destructive recovery. |
| P1 | Training/History | Dense evidence presentation has strong integrity but weak scanning: session rows, calculation notes, PRs and templates have similar emphasis. | Users must read technical detail before understanding performance. | Establish summary-first hierarchy, quieter evidence notes, stronger PR/session cards and contained horizontal data regions. |
| P1 | Progress/Coach | Tables and evidence dominate; uncertainty exists but is not visually separated from deterministic metrics. | Analytics feel utilitarian rather than decision-supportive. | Create summary metric hierarchy and consistent evidence/uncertainty panels without fabricating insights. |
| P1 | Cross-route | CSS contains repeated legacy override layers and inconsistent radii/shadows/spacing; `--surface-2` is referenced but not defined. | Visual language is fragile and hard to maintain. | Consolidate design tokens and add a final premium component layer without changing domain behavior. |
| P2 | Empty/disabled states | Empty states are truthful but visually plain; disabled image/provider capabilities consume space equal to available local capabilities. | The product feels less intentional in first-use/offline states. | Make empty states action-oriented and provider-dependent capabilities compact/secondary. |

## Non-negotiable preservation constraints

- No destructive rewrite and no change to validated nutrition/training calculation semantics.
- No external providers, cloud synchronization or vision activation.
- Missing data remains missing; it is never rendered as measured zero.
- Local-only/offline operation, backups, authentication safeguards and service-worker behavior remain intact.
- Hebrew-first RTL layout and LTR numeric isolation remain mandatory.

## Implementation closure notes — redesigned build

The P0 overflow findings were re-tested after implementation across 11 routes, 6 widths and both themes in Chromium and WebKit. Final matrix metrics report zero document-level horizontal-overflow captures. The Settings file-input intrinsic-width defect was isolated as the remaining overflow cause and corrected with constrained file-input layout.

The mobile navigation is now five destinations. Today has a direct command strip. Live hides internal revision terminology in ordinary user-facing contexts and exposes elapsed/rest/set context plus proposal review. Fuel uses compact capture modes, preselected top-recent food, quantity chips and grouped meals. These closures are evidenced in `docs/evidence/premium-product-overhaul-report.md` rather than inferred from source inspection alone.
