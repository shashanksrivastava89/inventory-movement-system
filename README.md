# Inventory Movement System (DIMS)

A system for sending demo instruments to customers and getting them back on a returnable basis: requests, approvals, statutory delivery challans, courier dockets, onward moves between customers and returns, with the correctness rules held in the database rather than in code review.

> **About this repository.** Built for a Fortune-500 life-sciences company and running in production there after security review and change-advisory-board (CAB) approval. This public copy is anonymised: the client's name and branding are replaced with "Acme", and every person, customer, product, price, address and identifier in the seed data is synthetic. Credentials and deployment runbooks are removed. Some test fixtures that were exports of real business files were not published, so a few tests fail (see [Tests](#tests)).

## Outcomes in production

| Metric | Value |
|---|---|
| Users (sales, sales admin, finance and warehouse) | 60 |
| SKUs under management | 15,000+ |

## The problem

Demo equipment moved on email threads and spreadsheets. Nobody could say where an instrument was, how long it had been out, or whether a returnable delivery challan was about to pass the 180-day GST limit. Passing that limit forces a tax invoice, which is the outcome the business most wants to avoid.

Two failures were described precisely by the business:

1. **Numbering.** Finance mandated a new statutory challan number series from 1 August 2026. A gap or a duplicate in that series is an audit finding.
2. **Double booking.** Several sales admins could commit the same available unit at the same moment, and nothing stopped it.

## What it does

- **A demo is a case with a chain of legs.** Warehouse → customer A → customer B → warehouse. Every hop is its own request and its own delivery challan.
- **Two clocks.** The category turnaround time runs per leg. The GST limit runs across the whole case and never resets. Both show wherever a case appears, with escalations before either is breached, and an automatic return is raised before the law forces one.
- **Approval routing from an approval matrix.** Routes are imported from an Excel matrix (requester → reviewer → sales admin → manager, plus extension approvers). Admins preview the impact of replacing a person before they commit the change.
- **Delivery challans and dockets.** GST delivery challans and pickup requests are rendered from one stored snapshot, as HTML for the screen and as PDF for the file that leaves. Couriers are booked and pickup and case-log emails are drafted.
- **Inventory and master data.** Products, the asset register, the customer master and locations, imported from Excel with validation, diffing and an audit trail.
- **Role-based workspaces** for requester, sales admin, approver, finance and assets, and system admin.

## Architecture

```mermaid
flowchart TB
    U[Browser] --> EA[App Service Easy Auth<br/>Entra ID]
    EA --> APP
    subgraph APP["One NestJS process, one origin"]
        SPA[Built React SPA<br/>served at /*]
        API["/api/* NestJS modules<br/>requests, cases, approvals, inventory,<br/>catalogue, customers, imports, admin"]
        DOM[domain/<br/>pure functions, no I/O]
        TX[One transaction per use case<br/>numbering, reservation, state machine,<br/>audit, notifications]
        OB[Outbox drain<br/>every 5 s]
        JOBS[Scheduled jobs<br/>reservations, ageing, GST limit, auto-returns]
    end
    API --> DOM
    API --> TX --> PG[(Azure Database for PostgreSQL 16<br/>Prisma, triggers, partial indexes)]
    OB --> CH[Email, in-app bell, Teams webhook]
    JOBS --> TX
    API --> BS[Blob store adapter<br/>Azure Blob, local disk or Postgres]
```

The API is a **modular monolith**: one deployable, with NestJS modules, dependency injection, guards and filters providing the seams. The built SPA is served from the same origin, so a deployed environment needs no CORS.

### Load-bearing mechanisms

These are described in [`docs/system-design.md`](docs/system-design.md) §5. Changing any of them changes whether the system is correct.

| Mechanism | How it works | Why this way |
|---|---|---|
| **Statutory numbering** | A counter row is locked with `SELECT … FOR UPDATE` inside the business transaction and released at commit. Every issued value gets a `NumberAllocation` row, cancelled ones included. | A database `SEQUENCE` caches values and does not return them on rollback. That is fine for surrogate keys and wrong for a statutory series, which must be continuous and explainable. |
| **Reservation without races** | A partial unique index allows one `ACTIVE` reservation per asset. Code inserts and handles the violation inside a `SAVEPOINT`. | A read-then-write check has a race window. The savepoint lets the loser be told who holds the unit and since when, instead of getting a 500. The first concurrency test run found that bug. |
| **Guarantees in the database** | Triggers make the audit trail append-only, approval decisions immutable, challan numbers unchangeable, and the case clock write-once. | They then hold for a migration script, a `psql` session and a future refactor, not only for today's code path. |
| **Transactional outbox** | Side effects are queued as rows in the same transaction. A dispatcher drains 25 at a time every 5 seconds, with 8 attempts and back-off capped at 15 minutes. Pending and failed counts appear on `/health`. | A rolled-back transaction has never sent a challan or an email. |
| **Notification registry** | One table defines each notification's audience, channels and text. Audiences are symbolic (`REQUESTOR`) and resolved inside the causing transaction. | Adding a process stage means adding a row. Seventeen hand-written enqueues came before this, and no two agreed. |
| **Configuration as data** | Business settings (hold window, e-way bill threshold, request freeze) live in `SystemSetting` with a 15-second cache and audited writes. | Business users can change them without a deploy. |

### Write path

```mermaid
sequenceDiagram
    autonumber
    participant SA as Sales admin
    participant API as NestJS controller
    participant SVC as Application service
    participant DB as PostgreSQL
    participant OB as Outbox drain
    SA->>API: Dispatch leg
    API->>SVC: Use case (guards passed)
    SVC->>DB: BEGIN
    SVC->>DB: Lock numbering row, allocate challan number
    SVC->>DB: Reserve asset (partial unique index, savepoint)
    SVC->>DB: Apply state transition, write audit rows
    SVC->>DB: Enqueue notifications and RENDER_CHALLAN_PDF
    SVC->>DB: COMMIT
    OB->>DB: Drain pending messages
    OB-->>SA: Email, bell, Teams (after commit only)
```

## Tech stack

| Layer | Technology |
|---|---|
| API | TypeScript, NestJS 10 modular monolith, Node 22 LTS on App Service |
| Data | PostgreSQL 16, Prisma 6 (54 models, 41 migrations), raw SQL for numbering, reservation and triggers; `decimal.js` with `numeric(18,2)` for money |
| Front end | React 18, TypeScript, Vite; a hand-written router and a small keyed store over `useSyncExternalStore`, with no state library |
| Documents | `pdfkit` with embedded IBM Plex Sans (the standard PDF fonts cannot print a rupee sign); HTML printables; ExcelJS for imports and the audit manifest; a hand-written stored-zip writer for audit bundles |
| Storage | `StorageService` over blob-store adapters: Azure Blob (`@azure/storage-blob` with `@azure/identity`), local disk and PostgreSQL |
| Scheduling | `@nestjs/schedule` in-process jobs |
| Identity | App Service Easy Auth with Entra ID; roles from the database |
| Tests | Vitest with SWC and Supertest, concurrency tests against real PostgreSQL, Playwright end-to-end with axe accessibility checks |
| Delivery | Packaging script that builds a self-contained zip and refuses to finish without the required artefacts; `az webapp deploy` |

## Architecture decisions

Three ADRs are in [`docs/adr/`](docs/adr/):

- **ADR-0001: SPA first.** The repository started as the React prototype, the requirements instrument walked through with the business. No backend slice was authorised until that review. Domain rules sat in an I/O-free `domain/` folder from the start, so they could be ported to the API later.
- **ADR-0002: two hosting shapes.** A minimal Express wrapper serves the prototype on the company's internal App Service pilot platform, which forbids persistence and auth libraries. The full NestJS product runs on its own App Service. Both entry points are real, and neither is a duplicate.
- **ADR-0003: NestJS and PostgreSQL instead of ASP.NET Core and Azure SQL.** The architecture blueprint recommended C#. The .NET SDK was not available on the build host, and the blueprint made concurrency tests against a real database engine non-negotiable. Every mechanism the blueprint relies on maps one-to-one to PostgreSQL, and the row lock is a closer fit than Azure SQL's hint syntax.

## Security

- **No authentication library, login route or password anywhere.** Easy Auth authenticates the request before it reaches the process and strips any inbound copy of the identity headers.
- **Roles come from the database,** keyed on the signed-in email, so a role change takes effect without a redeploy. Role checks are enforced on the server for every route.
- **Open access is explicit.** Local development and a deliberately open UAT mode (`AUTH_MODE=open`) are deployment settings, announced at boot, on `/health` and on `/api/me`.
- **No XSS surface from rich text.** Nothing calls `dangerouslySetInnerHTML`. Links are parsed and limited to http and https.
- **No path traversal.** `StorageService.safeResolve` refuses any path outside the storage root.
- **Migrations never run on boot.** The Prisma CLI is not in the deployed dependencies, so a restart cannot migrate a schema by accident.
- **No GUIDs, client IDs, tenant IDs or localhost URLs in source.**

## AI in this project

The runtime has no AI or LLM component. Every rule is deterministic, which suits statutory documents. I built the system with Claude Code and Cursor as pair programmers, working from the client's architecture blueprint.

## Running locally (synthetic data)

```bash
npm install && npm --prefix src/Dims.Web install && npm --prefix src/Dims.Api install
npm run dev                         # web front end with hot reload
```

For the API and database:

```bash
docker compose up -d                                # PostgreSQL 16 on port 5433
cp src/Dims.Api/.env.example src/Dims.Api/.env      # point DATABASE_URL at it
cd src/Dims.Api && npx prisma migrate deploy && npx prisma db seed
```

The seed data in `seed/` is fully synthetic. `master-data/approval-matrix/` contains a synthetic approval matrix.

## Tests

| Suite | Result on this public copy |
|---|---|
| Web (Vitest) | 971 of 972 passed |
| API (Vitest against PostgreSQL) | 945 passed, 2 failed, 55 skipped; 3 spec files cannot load |
| End-to-end | Playwright specs with axe accessibility checks in `e2e/` |

Expected failures:

- The web failure is date-dependent and also fails on the original code.
- The API failures need business files that were not published: the v2 approval matrix, the demo inventory upload sheet and the office letterhead.

The concurrency suites run real parallel transactions against PostgreSQL with file parallelism off. The design document explains why they are non-negotiable and the defect they caught.

## My role

I designed and built DIMS end to end from the client's architecture blueprint: the API, the data model and its database-level guarantees, the SPA, the packaging and the Azure deployment. I made the stack decision in ADR-0003 and wrote the concurrency tests that proved the two critical designs.

## Further reading

- [`docs/system-design.md`](docs/system-design.md): the full system design. Its "Known gaps" table predates some later work; for example, the code now includes the PDF renderer and an Azure Blob adapter.
- [`docs/adr/`](docs/adr/): architecture decision records.
- [`docs/journeys/`](docs/journeys/): user journeys.

## License

MIT. See [LICENSE](LICENSE).
