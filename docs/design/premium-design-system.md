# NIVNE Premium Product System

Baseline: `d62c8825b7147953234831af1ab5ae55ef68d106`  
Implementation branch: `devin/1764578094-premium-product-experience`

## Product model

NIVNE is organized as a mobile-first daily command loop rather than a collection of equally weighted tools.

1. **Today** answers what matters now: energy budget, protein, recent weight context, weekly rhythm, and the next honest action.
2. **Fuel** is a unified capture surface. Fast local search, recents, conversational multi-item drafts, templates and correction are primary; provider-dependent barcode/label/image capabilities remain visibly secondary and disabled when server policy disables them.
3. **Live** is the active workout surface. It presents elapsed time, rest time, current exercise, comparable previous sets, proposal review and undo before persistence.
4. **More** groups lower-frequency destinations — Progress, Coach, History, Check-in and Profile — so the mobile navigation can stay focused on five frequent actions.

## Visual language

The interface uses a restrained dark-first Israeli performance aesthetic: deep desaturated olive surfaces, sharp lime for active intent, blue/amber/teal nutrient differentiation, strong numerical hierarchy, bidirectional number isolation and compact evidence surfaces.

### Dark semantic tokens

| Token | Value | Role |
|---|---:|---|
| `--bg` | `#0E100D` | page background |
| `--surface` | `#171A15` | base cards |
| `--surface-2` | `#1D221A` | nested input/panel surface |
| `--elevated` | `#20251D` | raised controls |
| `--line` | `#364031` | borders |
| `--fg` | `#F5F7EF` | primary Hebrew/Latin text |
| `--muted` | `#A7AF9D` | secondary text |
| `--accent` | `#D4F652` | primary actions, protein, active state |
| `--warning` | `#F2BC78` | partial/estimated attention |
| `--danger` | `#F4A8A2` | destructive/error |
| `--success` | `#8DDC7A` | positive evidence |
| `--info` | `#9BBDF8` | informational/carbohydrate emphasis |

Light mode uses the same layout and hierarchy with neutral paper surfaces and dark green accent `#365D18`; it is not an inverted afterthought.

## Typography and numbers

The system font stack preserves platform-native Hebrew rendering. Numerals use `font-variant-numeric: tabular-nums` in budgets, rings, timers, metrics and comparisons. Dynamic numerals are wrapped in `<bdi>` at component level where direction mixing can occur. Missing values render as `—`, incomplete aggregates are labeled, and zero is never substituted for an unknown value.

## Layout rules

- Primary content column: `--content-max: 1180px`.
- Touch target floor: `--touch-min: 48px`.
- Card radius: 18–20px; control radius: 14px.
- No document-level horizontal overflow. Wide evidence is contained inside `.table-wrap`/`.evidence-table` scrolling regions.
- Dense grid children use `min-width: 0`; small screens collapse multi-column inputs before clipping.
- Safe-area insets are included in the mobile navigation and sticky Live composer.

## Motion

Motion is restrained and functional: 160ms control state transitions, no decorative autoplay, and existing `prefers-reduced-motion` support disables animations/transitions globally.

## Interaction standards

- Confirmation is explicit before persistence of AI/parser proposals.
- Provider output never mutates training or nutrition data directly.
- Editing keeps stable record identity.
- Measured, estimated and incomplete states use different wording rather than hidden normalization.
- Empty states explain the next useful action instead of impersonating data.

## Evidence requirements

Every release tied to this system must include fresh route screenshots at 320/375/390/430/768/1440 in both themes where feasible, document-overflow metrics, Chromium/WebKit production-build checks, accessibility keyboard/focus evidence and interaction counts for the principal quick-add, manual-food and check-in workflows.
