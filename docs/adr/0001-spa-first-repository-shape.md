# ADR-0001 — The repository starts as the SPA, shaped for the backend to follow

Date: 18 August 2026
Status: Accepted

## Context

DIMS-ARC-001 v0.2 section 15 prescribes a repository layout with six projects under
`src/`: `Dims.Api`, `Dims.Domain`, `Dims.Application`, `Dims.Infrastructure`, `Dims.Jobs`
and `Dims.Web`. Section 16 re-cut the release plan so that Release 1a is "the smallest
system that makes them compliant", and section 17 states that a design iteration should be
reviewed before Release 1a build starts.

The work in front of us is the v3 prototype — the requirements instrument that gets walked
through with the business. No backend slice is authorised until that review happens.

Creating five empty .NET project folders now would state a structure nobody is building
into yet, and would make the repository look further along than it is.

## Decision

Create `src/Dims.Web/` exactly as the blueprint prescribes, with its own `package.json`,
and leave the sibling project folders to be created by the slice that first needs them.
Repository-level concerns the blueprint also names — `docs/adr/`, `seed/` — exist now,
because they are already carrying content.

Inside `Dims.Web`, follow the blueprint's own subdivision: `features/` one folder per
module, `components/` for shared primitives, `lib/` for formatting and hooks. Two
departures, both additive:

- `domain/` is added alongside them. The blueprint puts domain logic in a separate .NET
  project with a hard no-I/O rule (C-1), and the front end needs the same rules — leg
  direction, the case clock, chip colours — to render at all. Keeping them in one
  I/O-free folder means they are unit-testable now and are the obvious thing to port when
  `Dims.Domain` is written, rather than being scattered through components.
- `api/` is not created yet. The blueprint has the SPA client generated from the OpenAPI
  spec (C-8), and there is no spec to generate from. The prototype's seeded data sits in
  `data/` behind the same shapes the client will return.

## Consequences

The repository runs and is checkable from day one: `npm run typecheck`, `npm run lint`,
`npm test`, `npm run build`.

When Release 1a starts, `Dims.Api` and its siblings are created next to `Dims.Web` with no
restructuring, and the rules in `src/domain/` become the specification for `Dims.Domain`
rather than a second implementation of it.

The risk is drift: the front-end domain rules and the eventual server-side ones could
diverge. This is mitigated by keeping the front-end rules deliberately thin — derivation
and presentation only, with no persistence or allocation logic — and by the tests naming
the blueprint conventions they enforce.
