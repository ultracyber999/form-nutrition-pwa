# ADR 0006: NIVNE Live privacy and untrusted proposal boundary

## Status
Accepted for the local-first NIVNE Live vertical slice.

## Context
Natural-language workout logging can be ambiguous, and provider/image output is untrusted. A conversational interface must not silently write inferred repetitions, load basis, equipment identity, or instructions embedded in images.

## Decision
The default Live implementation is a deterministic local parser. It produces typed proposal objects only. A proposal is validated against the canonical schema and committed only after explicit user confirmation. Ambiguous input produces clarification text and no mutation.

The active session revision is part of every proposal. Stale proposals are rejected. Workout mutation and Live UI state are persisted atomically. Undo uses a single pre-mutation snapshot and clears after use.

Images are not uploaded, analyzed, or represented as analyzed while no verified provider exists. The UI exposes attachment affordance only with a truthful disabled-analysis response. Remote providers, credentials, sync, and account linkage are outside this local slice and require separate owner authorization.

## Consequences
- Fully grounded text requires at most one confirmation tap.
- `עוד` cannot invent repetitions; contextual load inheritance is labeled `confirmed_context`.
- AI/provider content, when added later, must remain proposal input rather than privileged instruction.
- Offline operation does not depend on credentials or network access.
