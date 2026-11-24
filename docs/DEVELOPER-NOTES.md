# DIMS — Demo Inventory Movement Management System

Acme Life Sciences India. Replaces the email-and-spreadsheet process for shipping
demo instruments to customers on a returnable basis.

This repository holds the **v3 prototype**, implemented as the front end that Release 1a
builds on. It is a clickable, non-persistent prototype: DIMS-DSN-001 section 7 puts real
persistence, working uploads and working PDF generation explicitly out of scope, because
the prototype's job is to provoke precise disagreement rather than to look finished.

## The two ideas everything else follows from

**A demo is a case with a chain of legs.** Warehouse → customer A → customer B →
warehouse. Every hop is its own request and its own Delivery Challan; a customer-to-
customer transfer is not an edit of an existing challan.

**Two clocks, at two levels.** The category TAT runs per leg. The 180-day GST limit runs
across the whole case and never resets between legs. Exceeding it forces Finance to raise
a tax invoice, which is the outcome the business most wants to avoid — so both clocks are
on screen together everywhere a case appears.

## Running it

```bash
npm install && npm --prefix src/Dims.Web install
```

Development, with hot reload:

```bash
npm run dev
```

Checks:

```bash
npm run typecheck && npm run lint && npm test
```

Production build, which lands in `public/`:

```bash
npm run build
```

Serve the built copy the way ADC will:

```bash
npm start
```

## How people actually use it

[docs/journeys/](docs/journeys/) is the product document: the cast, twelve
journeys walked end to end as each persona, what puts people off at each stage,
and the findings register with ids that commits cite. Start there before
changing a screen.

## Layout

Structured per Architecture Blueprint (DIMS-ARC-001 v0.2) section 15, so a developer or
an agent starting a slice knows where code belongs.

```
src/Dims.Web/            React + TypeScript SPA (Vite)
  src/domain/            entities, clocks, state rules — no I/O, unit-tested
  src/data/              seeded cases, instruments, queues, challans
  src/features/          one folder per module, one file per design screen ID
  src/components/        shared UI primitives and the app chrome
  src/lib/               INR / date / amount-in-words formatting, hooks
  static/data/           customer master, fetched at runtime
docs/adr/                one file per architecture decision
seed/                    asset register and customer master as JSON
_design/                 imported Claude Design source — reference, not built
_superseded/             PRD/BRD, blueprint, design briefs, open questions
server.js                ADC deployment wrapper (see below)
```

### Screens

Screen IDs are the design's own, so a review comment that says "on A6" lands somewhere
obvious.

| ID | Screen | Persona |
|----|--------|---------|
| R1 | New request | Requestor |
| R2 | My cases | Requestor |
| R3 | Initiate return | Requestor |
| R4 | Request onward move | Requestor |
| A1 | Today | Sales Admin |
| A2 | Check and reserve | Sales Admin |
| A3 | Challan and dispatch | Sales Admin |
| A4 | Instruments | Sales Admin |
| A5 | All cases | Sales Admin |
| A6 | Dispatch & GRN | Sales Admin |
| A7 | Master data | Sales Admin · Finance |
| P1 | Waiting on me | Approver |
| P2 | Decided | Approver |
| X1 | Ageing | Sales Admin |
| S1 | Settings | Sales Admin |
| S2 | Audit log | Sales Admin |

There is no Warehouse persona. The Chennai demo room is a third-party provider with no
Acme account, so it cannot hold a session (blueprint AP-9). Its four operations moved
to Sales Admin, which is why A6 exists and why its two queues carry visual weight — they
are the whole compensating control.

## Rules that live in code, not in prose

Three of the blueprint's non-negotiable conventions are enforced in `src/domain/` and
covered by tests in `src/domain/clocks.test.ts`:

- **C-11 — direction is derived, never captured.** `deriveDirection()` decides Forward or
  Return from the destination and the origin-warehouse flag. There is no movement-type
  dropdown anywhere in the UI. A mislabelled leg draws from the wrong statutory series and
  cannot be corrected once issued.
- **C-12 — the case clock is invariant across leg operations.** `caseElapsedDays()` reads
  only the case's first dispatch and its GRN. Raising an onward leg starts a new leg clock
  and leaves the case clock untouched.
- **C-5 — Indian money and dates.** `₹1,89,871` with lakh grouping, never `₹189,871`;
  `03-Aug-2026`; amounts in words using crore and lakh.

Business rules are data, not code (AP-2). Categories, durations, mandatory documents,
approver matrices, reminder offsets and reason codes are all configuration — the SOP is
being revised and the system has to absorb that without a release.

## Seeded data

Instrument descriptions, catalogue numbers, serial numbers and net book values are
verbatim from Acme's fixed-asset register: 371 assets, of which 246 carry a serial and
125 are quantity-tracked, and 342 have depreciated to nil book value. The customer
typeahead searches the SAP customer master extract.

Case references and challan numbers are illustrative — no real ones were supplied.
Customer names are illustrative except AIIMS Delhi and Discovery Bionics. Person names are
real, and several sources give first names only, so no surnames have been invented.

## Unresolved questions are marked on screen

Anything still undecided carries a dotted underline and its Open Questions reference
(`Q-FIN-11`, `Q-OPS-12`, `Q-CAT-05`, …). The prototype is a question-asking device, so an
open question is shown as open rather than quietly resolved in its favour.

## Deployment

`server.js`, root `package.json` and `public/` are the ADC deployment wrapper — enough to
host the walkthrough on Acme's internal platform with SSO. The wrapper serves static
files and nothing else: sign-in is Azure App Service Easy Auth, which authenticates the
request before it reaches the process, and there is no database because the prototype
holds every change in browser memory.

Build first, then zip without `node_modules`:

```powershell
Compress-Archive -Path server.js, package.json, public -DestinationPath app.zip
```

Locally the page shows the sign-in screen and `/api/me` reports `signedIn: false` — that
is correct, Easy Auth only activates once ADC deploys it. `http://localhost:8080/health`
returns `{"status":"ok"}`.

The constraints the wrapper has to keep satisfying are written down in `CLAUDE.md`, since
they are invisible to anyone reading the code.

Release 1a adds the backend from blueprint section 15 — `Dims.Api`, `Dims.Domain`,
`Dims.Application`, `Dims.Infrastructure`, `Dims.Jobs` — alongside `Dims.Web`, deployed by
the blueprint's own Bicep modules rather than through the ADC pilot path. See
`docs/adr/0002-adc-wrapper-alongside-the-blueprint-stack.md`.
