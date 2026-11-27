# ADR 0005: Canonical workout data model and lossless migration

## Status
Accepted for the NIVNE release-candidate branch.

## Context
The original native workout schema and the historical archive schema represented repetitions, load basis, failure/RIR, provenance, duplicate sessions, and multi-segment drop work differently. Numeric matching or date-only reconciliation can fabricate sameness; silent suppression can hide legitimate repeated work.

## Decision
Use `canonicalWorkoutSessionSchema` as the training write/read model. Legacy native sessions and archive sessions are adapted into canonical sessions with deterministic IDs and provenance. The original legacy/archive records remain compatibility sources rather than being rewritten in-place.

Canonical writes are revision-checked. A workout/live-state pair is committed in one IndexedDB `meta` transaction. Export bundles may contain both legacy and canonical representations for backward compatibility; restore preserves unknown values and fractional repetition semantics.

Strength comparison uses explicit movement/equipment/configuration/load-basis identity and never numeric load alone. Same-day native/archive rows are excluded only when the exact occurrence signature matches; altered or legitimate repeated same-day work remains visible.

## Consequences
- Multiple sessions per calendar date are valid.
- Unknown load/reps remain null/incomplete rather than zero.
- Approximate volume is reported separately from exact counted volume.
- Legacy group-level failure/RIR is preserved at group level instead of being fabricated as segment-level truth.
- Archive/native unresolved overlap must remain visible or explicitly excluded with evidence; no date-only deletion is allowed.
