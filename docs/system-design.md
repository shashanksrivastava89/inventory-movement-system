# DIMS — System Design

Demo Inventory Movement Management System · Acme Life Sciences India

Status: describes the system as built on branch `main`, 12 September 2026.
Supersedes nothing. Amends nothing — where this document and
`_superseded/02 - DIMS Architecture Blueprint v0.2.docx` differ, the ADRs in
`docs/adr/` say why, and this document follows the code.

---

## 1. What the system is

DIMS replaces an email-and-spreadsheet process for shipping demo instruments to
customers on a returnable basis. Two ideas generate most of the architecture:

**A demo is a case with a chain of legs.** Warehouse → customer A → customer B →
warehouse. Every hop is its own booking and its own Delivery Challan. A
customer-to-customer transfer is not an edit of an existing challan; it is a new
leg on the same case.

**Two clocks, at two levels.** The category allowance runs per leg and starts at
installation. The 180-day GST limit runs across the whole case, starts at the
first dispatch and never resets. Exceeding it forces Finance to raise a tax
invoice — the outcome the business most wants to avoid — so both clocks appear
together wherever a case appears.

Everything downstream follows: the case clock is protected by a database trigger
rather than by convention, challan numbers are allocated under a row lock rather
than from a sequence, and direction is derived rather than captured.

---

## 2. Technology stack

### 2.1 Chosen stack

| Tier | Technology | Version | Why this one |
|---|---|---|---|
| Front end | React + TypeScript | 18.3 / 5.7 | Blueprint §15. Hand-written router, no state library — see §8. |
| Build | Vite | 6.0 | Outputs to repo-root `public/`, which both hosting shapes serve. |
| API | NestJS on Node | 10.4 / ≥20 (App Service runs 22 LTS) | Modular monolith with DI, guards and filters — the seams the blueprint's AP-6 asks for, without a second deployable. |
| ORM / migrations | Prisma | 6.2 | Typed client plus a migration history. Raw SQL where it matters (§6). |
| Database | PostgreSQL | 16 | Every mechanism the blueprint depends on is a Postgres feature. See ADR-0003. |
| Money | `decimal.js` + `Decimal(18,2)` | 10.4 | Never float (blueprint C-5). |
| Spreadsheets | ExcelJS | 4.4 | Master-data import parsing and the audit `manifest.xlsx`. |
| Uploads | Multer | 1.4 | Attachments to memory, then through `StorageService`. |
| Scheduling | `@nestjs/schedule` | 4.1 | In-process cron. No SQL Agent equivalent needed. |
| Tests | Vitest (+ SWC, Supertest) | 2.1 | SWC because Nest DI needs decorator metadata that esbuild does not emit. |
| Hosting | Azure App Service (Linux) | B1 | One instance, one origin, both halves. |
| Sign-in | App Service Easy Auth → Entra ID | — | No authentication library anywhere in the repository. |

### 2.2 Stack decisions worth knowing about

**Why not ASP.NET Core and Azure SQL, as the blueprint recommends?** The .NET
SDK is not available on the build host, and blueprint §18 makes the concurrency
tests against a real engine non-negotiable. A toolchain that cannot run those
tests is a plan, not a stack. Every mechanism maps across: the reservation
partial unique index is identical syntax, `SELECT … FOR UPDATE` is a closer fit
than `UPDLOCK, HOLDLOCK`, `numeric(18,2)` equals `decimal(18,2)`. Full
reasoning and the cost of the decision: `docs/adr/0003-nestjs-and-postgresql.md`.

**Why no state-management library on the front end?** Two hooks (`useResource`,
`useAction`) over a keyed module-level store, read through
`useSyncExternalStore`. The blueprint has the client generated from OpenAPI
later (C-8); a thin hand-written client makes that a swap rather than a
refactor.

**Why a hand-written zip writer (`domain/zip.ts`)?** The audit bundle ships PDFs
and JPEGs, which compress by a few percent. Stored entries (method 0) cost sixty
lines of well-understood format; a dependency costs more than that. It is tested
against a real unzip.

**Why no PDF library?** Challans, pickup requests and dockets render as HTML
(`domain/challan-html.ts`, `domain/sheet-html.ts`) and print from the browser.
The stored document is the line data plus its SHA-256, which is what makes it
reproducible years later; the PDF render is an outbox message that is currently
acknowledged and logged.

---

## 3. Deployment topology

```
                              ┌────────────────────────────┐
    Acme user  ──HTTPS──▶  │  Microsoft Entra ID        │
    (browser)                 │  tenant SSO                │
                              └─────────────┬──────────────┘
                                            │ Easy Auth handshake
                                            ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  Azure App Service   dims-uat    Linux · Node 22 LTS · B1 · HTTPS only      │
│                                                                             │
│  ┌───────────────────────────────────────────────────────────────────────┐  │
│  │  Easy Auth (platform)  — strips inbound copies, injects               │  │
│  │  x-ms-client-principal-name  +  x-ms-client-principal                 │  │
│  └───────────────────────────────┬───────────────────────────────────────┘  │
│                                  ▼                                          │
│  ┌───────────────────────────────────────────────────────────────────────┐  │
│  │  npm start → node server.js → require('./dist/main.js')               │  │
│  │                                                                       │  │
│  │  ONE NestJS process, ONE origin, serving both halves:                 │  │
│  │     /api/*      the API           /health    probe (Public)           │  │
│  │     /approve    emailed decision  /*         the built SPA            │  │
│  │                                                                       │  │
│  │  In-process timers:  outbox drain (5s) · 3 ageing jobs (§9)           │  │
│  └────────┬──────────────────────────────────────┬───────────────────────┘  │
│           │ Prisma over TCP 5432, TLS            │ node:fs                  │
└───────────┼──────────────────────────────────────┼──────────────────────────┘
            ▼                                      ▼
 ┌────────────────────────────────┐   ┌──────────────────────────────────────┐
 │ Azure DB for PostgreSQL        │   │ BLOB_ROOT  (App Service filesystem)  │
 │ Flexible Server 16             │   │   attachments/<requestRef>/…         │
 │ pg-dims-uat · B1ms · 32 GiB    │   │   challans/<number>-v<n>.pdf         │
 │ 7-day backups                  │   │ Azure Blob adapter: not yet written  │
 └────────────────────────────────┘   └──────────────────────────────────────┘

 Outbound, when configured at deploy:
   Microsoft Graph (mail)   — wired, not on: recorded as RECORDED_NOT_SENT
   TEAMS_WEBHOOK_URL        — channel exists; no URL in this repository
```

No CORS exists in a deployed environment: same origin, one hostname, one
certificate, one firewall rule. CORS is enabled only when `NODE_ENV !==
production`, where Vite serves the SPA on its own port.

### 3.1 Two hosting shapes, both real

The repository carries two entrypoints and they are not duplicates.

```
  ┌──────────────────────────────────────┐   ┌──────────────────────────────────────┐
  │  ROOT server.js — the ADC wrapper    │   │  .deploy/server.js — generated       │
  │                                      │   │                                      │
  │  express only, no build step         │   │  require('./dist/main.js')           │
  │  serves public/ + /health + /api/me  │   │  the full NestJS app + Prisma        │
  │  no database, state in browser memory│   │  Postgres, storage, jobs, outbox     │
  │                                      │   │                                      │
  │  Upload = server.js + package.json   │   │  Artefact = server.js + package.json │
  │           + public/                  │   │    + dist/ + prisma/ + public/       │
  │                                      │   │    + seed/ + node_modules/  (~90 MB) │
  │  For: the clickable prototype, on    │   │  For: the product, on the project's  │
  │  Acme's ADC pilot platform        │   │  own App Service                     │
  └──────────────────────────────────────┘   └──────────────────────────────────────┘
```

ADC's pilot constraints — `server.js` at the root, no auth library, no GUIDs or
localhost URLs in source, `app.listen(process.env.PORT || 8080, "0.0.0.0")`, a
`/health` endpoint, express-only dependencies, no persistence — apply to the
left-hand shape only. They are recorded in `CLAUDE.md` because nothing in
`server.js` explains them, and reasoned through in
`docs/adr/0002-adc-wrapper-alongside-the-blueprint-stack.md`.

---

## 4. Runtime architecture — the API

### 4.1 Layers

```
   HTTP
     │
     ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  EDGE                                                                    │
│    ValidationPipe (whitelist, forbidNonWhitelisted, transform)           │
│    IdentityGuard  (APP_GUARD)   — every route, @Public opts out         │
│    DomainExceptionFilter (APP_FILTER) — refusal ≠ crash                 │
└───────────────────────────────────┬──────────────────────────────────────┘
                                    ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  FEATURE MODULES  — controllers + services, one transaction per use case │
│                                                                          │
│   requests   approvals   cases    inventory   catalogue   customers      │
│   reference  numbering   imports  notifications  admin+search   jobs     │
└───────────────────┬──────────────────────────────┬───────────────────────┘
                    │ calls                        │ calls
                    ▼                              ▼
┌──────────────────────────────┐   ┌──────────────────────────────────────┐
│  DOMAIN   src/domain/*.ts    │   │  INFRASTRUCTURE  @Global module      │
│  NO I/O. NO framework.       │   │                                      │
│  Pure functions, unit-tested │   │  PrismaService   runInTransaction    │
│                              │   │  AuditService    the ONLY writer     │
│  leg-state-machine  clocks   │   │  OutboxService   enqueue + drain     │
│  direction  tax  valuation   │   │  SettingsService config from the DB  │
│  slotting  availability      │   │  StorageService  blobs + SHA-256     │
│  notifications  stage-times  │   │  OriginService   "where is home?"    │
│  challan-html  sheet-html    │   │  IdentityService principal → user    │
│  zip  audit-manifest  places │   └───────────────────┬──────────────────┘
│  money  numbering-format     │                       │
└──────────────────────────────┘                       ▼
                                        ┌──────────────────────────────────┐
                                        │  PostgreSQL 16  ·  filesystem    │
                                        └──────────────────────────────────┘
```

The domain folder has zero imports of Prisma or Nest — verified, not asserted.
That is blueprint C-1, and it is what makes 198 domain tests run without a
database.

### 4.2 Module responsibilities

| Module | Owns | Principal routes |
|---|---|---|
| `health` | Liveness, and who the caller is | `GET /health` (Public), `GET /api/me` |
| `reference` | Categories, document types, reason codes, people, states, places, locations, settings | `/api/reference/*` |
| `catalogue` | Products ranked against a destination, with their pickup points | `GET /api/products` |
| `customers` | SAP customer search, ad-hoc customers, ship-to addresses | `/api/customers`, `/api/customers/ship-to` |
| `inventory` | Fleet, availability, block/unblock, relocation, history | `/api/assets/*` |
| `numbering` | Series, allocations, continuity report | `/api/numbering/*` |
| `requests` | Booking lifecycle: draft → submit → review → clone/withdraw | `/api/requests/*` |
| `approvals` | Approval tasks, decisions, token decisions, the emailed `/approve` page | `/api/approvals/*`, `GET|POST /approve` |
| `cases` | The whole movement: challan, docket, dispatch, delivery, install, GRN, docket history, audit export | `/api/cases/*`, `/api/legs/*`, `/api/dockets/*` |
| `notifications` | Bell feed, mark-read; channel adapters | `/api/notifications/*` |
| `imports` | Master-data upload → diff → apply | `/api/imports/*` |
| `admin` + `search` | Audit log, mailbox, stage times, utilisation, whereabouts, ageing, cancelled challans, follow-ups, settings, global search | `/api/admin/*`, `/api/search` |
| `jobs` | The three schedulers, plus on-demand triggers | `POST /api/admin/jobs/:name/run` |

`cases` is the largest module by a wide margin (~4,600 lines across controller
and service) because the movement is where the process actually lives. It is the
first candidate if a module is ever split.

---

## 5. Cross-cutting mechanisms

These are the parts that are load-bearing. Changing one of them changes whether
the system is correct, not just whether it is tidy.

```
┌───────────────────────────────────────────────────────────────────────────┐
│                         ONE BUSINESS TRANSACTION                          │
│              prisma.runInTransaction(tx => …)  — C-2, opened in           │
│              the application layer, never in a controller                 │
│                                                                           │
│   ┌────────────────┐  ┌────────────────┐  ┌────────────────┐             │
│   │ NumberingSvc   │  │ ReservationSvc │  │ state machine  │             │
│   │ allocate(tx)   │  │ reserve(tx)    │  │ applyTransition│             │
│   │ row lock held  │  │ insert, catch  │  │ pure guard     │             │
│   │ to commit      │  │ 23505          │  │ check          │             │
│   └───────┬────────┘  └───────┬────────┘  └───────┬────────┘             │
│           └───────────────────┼───────────────────┘                       │
│                               ▼                                           │
│   ┌──────────────────────┐   ┌──────────────────────┐                    │
│   │ AuditService         │   │ NotificationsService │                    │
│   │ .record(tx, …)       │   │ .notify(tx, kind, …) │                    │
│   │ append-only,         │   │ resolves audience    │                    │
│   │ one writer           │   │ NOW, composes NOW,   │                    │
│   │                      │   │ enqueues per channel │                    │
│   └──────────────────────┘   └──────────┬───────────┘                    │
│                                         ▼                                 │
│                              ┌──────────────────────┐                     │
│                              │ OutboxMessage rows   │  no side effect     │
│                              │ status = PENDING     │  inside the tx      │
│                              └──────────┬───────────┘                     │
└─────────────────────────────────────────┼─────────────────────────────────┘
                                   COMMIT │  (a rollback has told nobody)
                                          ▼
                    ┌─────────────────────────────────────────┐
                    │  OutboxService.drain()  @Interval(5s)   │
                    │  25 at a time · isolated · 8 attempts   │
                    │  exponential backoff capped at 15 min   │
                    └────────┬───────────┬───────────┬────────┘
                             ▼           ▼           ▼
                    ┌──────────┐  ┌──────────┐  ┌──────────┐
                    │ EMAIL    │  │ IN_APP   │  │ TEAMS    │
                    │ recorded │  │ bell row │  │ webhook  │
                    │ not sent │  │          │  │ if set   │
                    └──────────┘  └──────────┘  └──────────┘
```

### 5.1 Numbering — Critical Design 1

The highest-risk component, with the least slack: Finance mandated the new
sequencing from 1 August 2026.

A counter row (`NumberingSeries`) is locked with `SELECT … FOR UPDATE` inside
the business transaction, incremented, and released at commit. **Not a database
`SEQUENCE`** — sequences cache values in memory and do not return them on
rollback, which is correct for surrogate keys and wrong for a statutory document
series. Every value ever issued gets a `NumberAllocation` row, cancelled ones
included, so Finance can be shown a continuous list and can ask what happened to
any number in it.

The lock is held for: allocate → register → stamp → queue → commit. No PDF
render and no mail inside it.

A challan number, once stamped, is immutable — enforced by the
`MovementLeg_challan_number_immutable` trigger, not by code review.

### 5.2 Reservation — Critical Design 2

The business described the failure precisely: several Sales Admins, one
available unit, nothing stopping two of them committing it.

The arbiter is a **partial unique index**:

```sql
CREATE UNIQUE INDEX "UX_Reservation_ActiveAsset"
    ON "Reservation" ("assetId") WHERE "status" = 'ACTIVE';
```

Application code does not check-then-insert. It inserts and handles the
violation — a read-then-write check has a race window and this does not. The
insert is wrapped in a `SAVEPOINT` so the aborted statement does not take the
enclosing transaction with it, which is what lets the loser be told *who* holds
the unit and since when instead of receiving a 500. That savepoint exists
because the first concurrency test run found the bug.

Prisma cannot express a partial unique index, so it lives in raw migration SQL
and surfaces as an unknown error carrying SQLSTATE 23505 rather than P2002.
`isUniqueViolation` handles both shapes.

### 5.3 Guarantees that belong to the database

| Guarantee | Mechanism |
|---|---|
| One ACTIVE reservation per asset | `UX_Reservation_ActiveAsset` partial unique index |
| Exactly one origin warehouse | `UX_Location_SingleOriginWarehouse` on `((true)) WHERE isOriginWarehouse` |
| Audit trail is append-only | `AuditEvent_no_update` / `_no_delete` triggers (plus INSERT/SELECT-only grants in Azure) |
| Approval decisions are immutable | `ApprovalDecision_no_update` trigger — a reversal is a new row |
| Challan numbers never change | `MovementLeg_challan_number_immutable` trigger |
| The case clock cannot be restarted | `DemoCase_clock_write_once` trigger on `firstDispatchedAt` / `grnAt` |

Putting these in the database rather than in services means they hold for a
migration script, a psql session and a future refactor, not only for the code
path that exists today.

### 5.4 The transactional outbox

No side effects inside a business transaction (C-4, AP-4). `enqueue` takes the
transaction client so the message commits with the change that caused it. A
rolled-back transaction has never sent a challan.

The dispatcher drains on a 5-second interval, 25 messages at a time, each in
isolation: a handler that throws marks its own message for retry and does not
stop the others. Eight attempts, exponential backoff capped at 15 minutes, then
`FAILED`. `OutboxService.health()` reports pending and failed counts on
`/health`, so a stuck queue is visible rather than inferred.

### 5.5 Notifications

`NotificationsService.notify(tx, kind, facts)` against the registry in
`domain/notifications.ts`. One table says, for each thing worth telling somebody:
who the audience is, which channels carry it, and what it says.

Audiences are **symbolic** — `REQUESTOR`, not an address — because the same
notification reaches a person by mail and by a bell in the app, and those need
different identifiers for the same human. Resolution happens at enqueue time
inside the causing transaction, not at delivery time, so the audience is frozen
with the event and a rolled-back change has told nobody.

Adding a stage to the process means adding a row, not remembering to write an
`outbox.enqueue`. Seventeen hand-written enqueues preceded this and no two
agreed.

Bodies are pre-composed, editable, and plain text with `[label](https://…)`
links parsed by `domain/rich-text.ts` on the API and `components/Linkified.tsx`
in the SPA. Nothing anywhere calls `dangerouslySetInnerHTML`.

### 5.6 Audit

One writer, `AuditService`, taking the transaction client. Nothing else in the
codebase inserts into `AuditEvent`. Two shapes: `record` for a whole action,
`recordChanges` for one row per changed field with before and after values —
and `recordChanges` drops changes where rendered before equals rendered after,
so the trail carries material changes only.

### 5.7 Configuration

Blueprint C-7: configuration is read from the database for anything a business
user could plausibly want to change. `SystemSetting` holds the reservation hold
window, the e-way bill threshold, nil-value substitutes, the request freeze and
`HIDDEN_SCREENS`. A 15-second cache; writes are audited.

The environment holds only what belongs to a deploy: `DATABASE_URL`, `PORT`,
`NODE_ENV`, `AUTH_MODE`, `BLOB_ROOT`, `SPA_ROOT`, `APP_BASE_URL`,
`PUBLIC_BASE_URL`, `TEAMS_WEBHOOK_URL`, `DEV_USER_EMAIL`. No secret and no
identity value exists in this repository.

### 5.8 Storage

`StorageService` behind an interface, per the blueprint's rule that every
Phase 1 shortcut sits behind one so the Phase 2 upgrade is an adapter swap.
Writes return path, SHA-256 and size; a path is written once and never
overwritten (AP-7) — a regenerated challan gets a new path and a new version
row. `safeResolve` refuses anything that escapes the storage root, because
stored paths are built from user-supplied file names.

`has()` exists so a database restored into an environment whose blob store is
empty answers "not in this environment" rather than 500.

---

## 6. Data model

```
                        ┌───────────────┐
                        │  DemoRequest  │  the booking: who, what, where to,
                        │  requestRef   │  which papers, the planned dates
                        └───┬───────┬───┘
            openLegFrom     │       │  lines
            RequestInTx     │       ▼
                            │   ┌──────────────────┐
                            │   │ DemoRequestLine  │
                            │   └──────────────────┘
                            ▼
      ┌──────────────┐   ┌──────────────────────────┐   ┌──────────────────┐
      │  DemoCase    │◀──│      MovementLeg         │──▶│ MovementLegLine  │
      │  caseRef     │ 1:N│  legSequence, direction  │   │ HSN, GST, value  │
      │  assetId     │   │  challanNumber (unique)  │   └──────────────────┘
      │  firstDisp.  │   │  status ∈ 23 values      │
      │  grnAt       │   └───┬──────────┬───────┬───┘
      │  ── the 180d │       │          │       │
      │     clock ── │       ▼          ▼       ▼
      └───┬──────────┘  ┌────────┐ ┌─────────┐ ┌───────────────────┐
          │             │LegEvent│ │Attachment│ │ GeneratedDocument │
          ▼             └────────┘ └─────────┘ │ immutable + sha256│
      ┌──────────┐                             └───────────────────┘
      │CaseEvent │
      │FollowUp  │
      └──────────┘

  Custody and stock                     Numbering
  ┌──────────────┐                      ┌──────────────────┐
  │  DemoAsset   │──┬──▶ AssetStatus    │ NumberingSeries  │ counter row
  │  serial, NBV │  └──▶ AssetStatusHist│ NumberAllocation │ every value ever
  └──────┬───────┘                      └──────────────────┘
         │  ┌──────────────────────────────┐
         └─▶│ Reservation  (ACTIVE unique) │
            │ AvailabilitySubscription     │
            └──────────────────────────────┘

  Master data (imported, never written from an operational screen)
  ┌──────────┐ ┌──────────┐ ┌───────────────┐ ┌──────────┐ ┌───────────────┐
  │ Product  │ │ Customer │ │ ShipToAddress │ │ Location │ │ CategoryMaster│
  │ HSN, GST │ │ isSap…   │ │ locationId ⚑  │ │ origin ⚑ │ │ allowance,    │
  └──────────┘ └──────────┘ └───────────────┘ └──────────┘ │ docs, ageing  │
                                                            └───────────────┘

  Governance                     Integration
  ┌────────────┐ ┌────────────┐  ┌─────────────┐ ┌──────────────┐
  │ AuditEvent │ │ AppUser    │  │ ImportBatch │ │ OutboxMessage│
  │ append-only│ │ AppRole…   │  │ ImportRow   │ │ Notification │
  │            │ │ SystemSet… │  │ ImportExcep.│ │ Log / InApp  │
  └────────────┘ └────────────┘  └─────────────┘ └──────────────┘
```

45 models, 19 enums, 15 migrations. Money is `Decimal(18,2)` throughout.

### 6.1 Rules the shape encodes

- **Direction is derived, never captured** (C-11). `domain/direction.ts` decides
  Forward or Return from the destination and the origin-warehouse flag — by
  `ShipToAddress.locationId` first, then GSTIN + pin code, then an exact name
  match on `partyType = 'ACME'` rows only. No API accepts direction from a
  client; no UI offers a movement-type dropdown. A mislabelled leg draws from the
  wrong statutory series and cannot be corrected once issued.
- **The case clock is computed from two fields only** (C-12), both write-once at
  the database level. Raising an onward leg starts a new leg clock and leaves the
  case clock untouched.
- **A movement always starts from a booking — except the trip home.** Exactly two
  code paths create a `MovementLeg`: `openLegFromRequestInTx`, which refuses
  anything not `APPROVED`, and `requestReturn`. A request addressed to the origin
  warehouse is refused at create, at submit and at approval.
- **DIMS is the system of record for custody, not for customers or inventory**
  (AP-1). An import may tell us an address changed; it may not tell us an
  instrument is in Chennai when DIMS has it out on a case. Where they disagree,
  the import raises an exception and DIMS wins.
- **Business rules are data, not code** (AP-2). Categories, allowances, mandatory
  documents, approver matrices, reminder offsets and reason codes are all rows.
  The SOP is being revised and the system has to absorb that without a release.

---

## 7. A write path, end to end

Approving a booking, which is where most of the mechanisms meet:

```
  Approver clicks Approve  (P1, or the /approve page from an emailed link)
            │
            ▼
  IdentityGuard ── resolves Easy Auth headers → AppUser + roles
            │      role not held → 403 NOT_ENTITLED
            ▼
  ValidationPipe ── unknown field → 400 (a client on a different version)
            │
            ▼
  ApprovalsService.decide()
            │
            └──▶ prisma.runInTransaction(tx => {
                     applyLegTransition(APPROVE)      ← pure, guards checked
                       guard fails → 422 TRANSITION_REFUSED, with the sentence
                     openLegFromRequestInTx(tx)       ← refuses non-APPROVED
                     numbering.allocate(tx)           ← FOR UPDATE on the series row
                     write GeneratedDocument + sha256 ← the challan snapshot
                     audit.record(tx, …)              ← the single writer
                     notifications.notify(tx, …)      ← resolves audience, enqueues
                 })                                      one OutboxMessage per channel
            │
         COMMIT ── or roll back, in which case: no number burned, no challan,
            │      nobody told, no custody change
            ▼
  ≤5s later  OutboxService.drain() → EmailChannel · InAppChannel · TeamsChannel
```

The refusal path matters as much as the success path.
`DomainExceptionFilter` turns a guard saying no into **422 with the sentence the
domain wrote**, a reservation race into **409 naming the holder**, and an
entitlement failure into **403** — never "Internal Server Error". The SPA's
`ApiError.isRefusal` reads 409/422/403 and shows the message inline on the
control the user pressed.

---

## 8. Front end architecture

```
  index.html → main.tsx
        │
        ▼
  ┌────────────────────────────────────────────────────────────────────┐
  │ SessionProvider  (app/session.tsx)                                 │
  │   GET /api/me → roles → persona. Persona switcher ONLY where       │
  │   authMode = open. Roles are advisory here; the API enforces.      │
  └───────────────────────────┬────────────────────────────────────────┘
                              ▼
  ┌────────────────────────────────────────────────────────────────────┐
  │ app/routes.ts  the route table · app/router.tsx  match + navigate   │
  │ app/cache.tsx  useResource / useAction · app/legacy.ts  old ids     │
  └───────────────────────────┬────────────────────────────────────────┘
                              ▼
  ┌────────────────────────────────────────────────────────────────────┐
  │ App.tsx — one entry per route name, resolved against persona        │
  │           and HIDDEN_SCREENS                                        │
  │   AppShell ▸ ErrorBoundary(resetKey=route) ▸ <Screen/>              │
  └───────────────────────────┬────────────────────────────────────────┘
                              ▼
  ┌──────────────────┐  ┌──────────────────┐  ┌────────────────────────┐
  │ screens/         │  │ ui/   shell/     │  │ domain/  — no I/O      │
  │ admin/     (16)  │  │ Row    AppShell  │  │ nextStep  oneThing     │
  │ requestor/  (2)  │  │ Cta    Sidebar   │  │ rail  today  desk      │
  │ approver/   (4)  │  │ Sheet  Search    │  │ cases  review  wizard  │
  │ shared/     (3)  │  │ Rail   Bell      │  │ requestor  approvals   │
  └────────┬─────────┘  │ TwoClocks        │  │ place  legs  route     │
           │            │ Papers Token     │  └────────────────────────┘
           │            │ Form   Toast     │  ┌────────────────────────┐
           │            │ Linkified        │  │ lib/ format csv print  │
           │            └──────────────────┘  │      uploads saveBlob  │
           ▼                                  └────────────────────────┘
  ┌────────────────────────────────────────────────────────────────────┐
  │ app/cache.tsx  useResource (keyed, invalidated)  ·  useAction       │
  │ api/client.ts  the ONLY place a URL is built. BASE = /api           │
  └───────────────────────────┬────────────────────────────────────────┘
                              ▼  fetch, same origin in every deployed env
                         ┌─────────┐
                         │  /api   │
                         └─────────┘
```

**Screen IDs were the design's own** — R1–R4, A1–A7, P1–P2, X1–X4, S1–S4. The
API still speaks them (a search hit names a screen), so `app/legacy.ts` keeps a
tested mapping from each to a route; the SPA itself is addressed by route name
and by URL.

**The app has addresses.** `app/routes.ts` is the whole route table and the
matcher; screens build every URL through `paths.*` and never write one by hand.
Two rules its tests hold: no dot in any client path, because the API serves
`index.html` only for paths without one, so a dotted route 404s on reload; and
static segments before parameters, or `/approvals/decided` is read as a task
called "decided". `RouteDef.parent` lights the nav entry a deep screen was
reached from, and the bar offers the way back. The API still speaks in the old
screen ids — a search hit for an approved request carries a *case* id — so
`app/legacy.ts` translates, with a test per case.

**A load carries a run token**, not a shared "alive" flag. With a shared flag,
two overlapping loads let the slower, older one overwrite the newer answer and
the screen showed stale state until somebody pressed refresh. `useResource`
keeps that, and adds a key: an act says which keys it invalidates, so the
screens that show the thing it changed reload and the rest do not.

**There is no Warehouse persona.** The Chennai demo room is a third-party
provider with no Acme account, so it cannot hold a session (AP-9). Its four
operations moved to Sales Admin, which is why the movement page exists and why
Today leads with what is waiting on them — it is the whole compensating control.

**What each persona sees** follows the roles the account carries, filtered by
`HIDDEN_SCREENS` from `SystemSetting`. Only seven optional screens can be
hidden; Settings never can.

---

## 9. Scheduled work

Everything else in DIMS happens because someone did something. These happen
because a date arrived, and without them the system quietly stops being true.

| Job | Cadence | What it does |
|---|---|---|
| `releaseExpiredReservations` | `@Interval(5 min)` | Releases holds past their window, so a stale hold stops blocking a colleague |
| `ageLegs` | `@Cron(hourly)` | Moves legs to `DUE_SOON` / `OVERDUE` and queues a reminder |
| `alertOnStatutoryLimit` | `@Cron(hourly)` | Marks a case `AT_RISK` near the 180-day wall; the notification log's unique key deduplicates to once per case per day |
| `raiseAutoReturns` | `@Cron(hourly)` | Calls an instrument home before the law has to, through the same code path a human uses |

All are **idempotent** — they compute the state that ought to hold and move only
what disagrees. That matters because App Service can restart at any moment and
because a job nobody dares re-run is a job nobody fixes. They enqueue rather
than send, so a job that dies halfway has not half-emailed anybody.

Hourly is right in production and unhelpful in UAT, so Sys Admin or Sales Admin
can fire any of them on demand: `POST /api/admin/jobs/:name/run` calls the same
method the schedule calls. An unknown name is a 404, never a silent success.

---

## 10. Identity and security

```
  Browser ──▶ Easy Auth ──▶ x-ms-client-principal-name  ──▶ IdentityGuard
              (platform)    x-ms-client-principal (b64)      │
                                                             ▼
                                            AppUser by email (lowercased)
                                            + AppRoleAssignment rows
                                                             │
                                     @Roles(...) on the route │→ 403 if not held
```

- **No authentication library. No login route. No token exchange. No password
  anywhere in the system.** Easy Auth authenticates the request before it
  reaches the process; the platform strips any inbound copy of those headers
  before forwarding. That is the whole security model, and it holds only while
  the app is reachable exclusively through App Service.
- **Roles come from the database**, keyed on the signed-in email, so a role
  change takes effect without a redeploy and exactly one place decides what a
  person may do.
- **Two documented open-access fallbacks**, both explicit: `NODE_ENV !==
  production` (local development, where Easy Auth does not run) and
  `AUTH_MODE=open` (a UAT box deliberately left open so the business team can
  test before Entra groups are granted). Open mode is a deployment setting,
  never a code path a request can choose, and it is announced at boot, on
  `/health` and on `/api/me` so nobody mistakes a UAT box for a secured one.
  Turning it off is one app-setting deletion; no redeploy.
- **Role checks are enforced server-side.** A hidden button is a courtesy, not a
  control. Onward routing is `SALES_ADMIN` only and the API refuses it for
  anyone else, not just the UI.
- **`REINSTATE_HOLDER` is deliberately absent from `ACTION_LABELS`** so no
  screen offers it, though the transition exists for the cancel-a-pending-return
  path.
- **No GUID, client ID, tenant ID, placeholder identity value or localhost URL
  in source** — an ADC validation rule that is worth keeping regardless.
- **XSS**: nothing calls `dangerouslySetInnerHTML`; link markup goes through
  `domain/rich-text.ts` / `Linkified.tsx`, http and https only.
- **Path traversal**: `StorageService.safeResolve` refuses anything outside the
  storage root.

---

## 11. Build and deployment pipeline

```
  npm run build (web)              npx nest build (api)
      Vite → /public/                  tsc → src/Dims.Api/dist/
            │                                  │
            └──────────────┬───────────────────┘
                           ▼
            node scripts/package-for-azure.mjs
                           │
            stage into .deploy/ :
              dist/  prisma/  public/  seed/
              package.json  (runtime deps only — NO prisma CLI)
              server.js     (require('./dist/main.js'))
                           │
            npm install --omit=dev --ignore-scripts
            npx prisma generate            ← then the CLI is removed again
            drop non-debian query engines  ← Linux only runs one
            rm .env                        ← would override App Service config
                           │
            ┌──────────────┴───────────────┐
            │  REFUSES to finish without:  │
            │    dist/main.js              │
            │    public/index.html         │
            │    @nestjs/core              │
            │    .prisma/client            │
            │    node_modules ≥ 100 MB     │
            └──────────────┬───────────────┘
                           ▼
            Compress-Archive → ~90 MB zip
            az webapp deploy --type zip
```

`SCM_DO_BUILD_DURING_DEPLOYMENT` is **false** on purpose: Oryx installing NestJS
and Prisma on a B1 instance took long enough to time the deployment out, and an
artefact needing no server-side build is what ADC prefers anyway.

**Migrations are never applied by the app on boot.** The Prisma CLI is not in the
deployed dependencies, for exactly that reason — an app restart must not be able
to migrate a schema by accident. `prisma migrate deploy` runs from a developer
machine or CI against the target database.

The artefact guard exists because a zip taken mid-stage once shipped 4.6 MB and
the site answered 503 until the next deploy.

---

## 12. Testing strategy

| Suite | Where | Count | Runs against |
|---|---|---|---|
| Domain | `src/domain/*.spec.ts` | 198 + 9 + 22 | Nothing. Pure functions. |
| Concurrency — numbering | `test/numbering.concurrency.spec.ts` | 6 | **Real PostgreSQL** |
| Concurrency — reservation | `test/reservation.concurrency.spec.ts` | 6 | **Real PostgreSQL** |
| Soft reserve | `test/soft-reserve.spec.ts` | 5 | **Real PostgreSQL** |
| Lifecycle e2e | `test/lifecycle.e2e.spec.ts` | 28 | Booted Nest app + PostgreSQL |
| SPA domain / format | `src/Dims.Web/src/**/*.test.ts` | 38 | Nothing. |

Blueprint §18 is emphatic that the concurrency tests must run against a real SQL
engine, not an in-memory provider, and calls it non-negotiable. They do:
`fileParallelism: false`, real parallel transactions, `docker-compose.yml` brings
up Postgres 16 on port 5433 (not 5432, so it never collides with another
project's database).

Those tests have already earned their place. The first run surfaced a genuine
defect — a unique violation aborts the enclosing PostgreSQL transaction, so the
code that looked up *who* held the contested asset was itself failing, and every
loser of a race would have received an opaque error instead of a name and a
time. The fix was the savepoint in §5.2. That bug would have reached production
under any stack; it was found because the test could run.

---

## 13. Known gaps

Deliberate and named, not oversights.

| Gap | State | What closing it costs |
|---|---|---|
| **No mail is sent** | Every notification is recorded in `NotificationLog` with channel `RECORDED_NOT_SENT`, so the intent is visible and reviewable | One `send` call inside `EmailChannel.deliver`. Subject and body are already in the envelope, byte for byte as the sender read them. |
| **No HSN codes or GST rates** | No supplied file carries them; a challan is refused by name rather than inventing a code | The Finance file, through A7. One product at a time can be unblocked through an audited endpoint meanwhile. |
| **No challan PDF** | Generated, numbered and fully reproducible from stored line data; the movement page renders it on screen for printing | The `RENDER_CHALLAN_PDF` outbox message is acknowledged and logged; a renderer plugs into that handler. |
| **Storage is local disk only** | `StorageService` is the interface; only the filesystem driver exists, and App Service's filesystem does not survive a redeploy | An Azure Blob adapter behind the same interface. Nothing above the file knows which is in use. |
| **API client is hand-written** | Deliberately thin, one file, nothing above it builds a URL | Blueprint C-8 generates it from OpenAPI. `@nestjs/swagger` is already a dependency. |
| **Sign-in is off in UAT** | `AUTH_MODE=open`, announced at boot, on `/health` and on `/api/me` | Delete one app setting. No redeploy. |
| **Secrets are app settings** | The database password exists nowhere in this repository | Key Vault references — the right next step before anything beyond UAT. |
| **`README.md` predates the API** | It still describes the SPA-only prototype: "there is no database", Release 1a as future work | A rewrite. The API, its schema and its deployment are all real now. |

---

## 14. Where to read next

| Question | File |
|---|---|
| Why NestJS and PostgreSQL, not the blueprint's C# stack? | `docs/adr/0003-nestjs-and-postgresql.md` |
| Why is there an `express`-only `server.js` at the root? | `docs/adr/0002-adc-wrapper-alongside-the-blueprint-stack.md` |
| Why did the repository start as the SPA alone? | `docs/adr/0001-spa-first-repository-shape.md` |
| How do I deploy, migrate, seed or rotate a secret? | `docs/deployment.md` |
| What does the customer master get wrong, and how is it handled? | `master-data/README.md` |
| What rules must a change not break? | `CLAUDE.md` |
| What is still undecided? | `docs/questions-for-the-team.md`, `_superseded/04 - DIMS Open Questions v0.2.xlsx` |
