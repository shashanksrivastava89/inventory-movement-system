# Inventory Movement System (DIMS)

A system for moving demo instruments out to customers and back on a returnable basis. It covers requests, approvals, delivery challans, courier dockets, onward moves between customers, and returns.

> **About this repository.** Built for a Fortune-500 life-sciences company and running in production there after security review and change-advisory-board (CAB) approval. This public copy is anonymised: the client's name and branding are replaced with the placeholder "Acme", and every person, customer, product, price, address and identifier in the seed data is synthetic. Internal hostnames, cloud resource names, credentials and deployment runbooks have been removed. Some test fixtures that were exports of real business files were not published, so a few tests are expected to fail (listed under **Tests**).

## Outcomes in production

- **60 users** across sales, sales admin, finance and warehouse
- **15,000+ SKUs** under management
- Live in production after security review and CAB approval

## The problem

Demo equipment moved on email threads and spreadsheets. Nobody could say where an instrument was, how long it had been out, or whether a returnable delivery challan was about to breach the 180-day GST limit. Breaching that limit forces a tax invoice, which is the outcome the business most wants to avoid.

## What it does

- **A demo is a case with a chain of legs.** Warehouse → customer A → customer B → warehouse. Every hop is its own request and its own delivery challan.
- **Two clocks.** The category turnaround time runs per leg, and the GST limit runs across the whole case without resetting. Both are shown wherever a case appears, with escalations before either is breached.
- **Approval routing from an approval matrix.** Approval routes are imported from an Excel matrix (requester → reviewer → sales admin → manager, plus extension approvers). Admins can preview the impact of replacing a person before they commit the change.
- **Delivery challans and dockets.** Generates GST-compliant delivery challan PDFs on the office letterhead, books couriers, and drafts the pickup and case-log emails.
- **Inventory and master data.** Products, the asset register, the customer master and locations, imported from Excel with validation, diffing and an audit trail.
- **Role-based workspaces** for requestor, sales admin, approver, finance/assets and system admin.

## Architecture

```
React SPA (src/Dims.Web)  ──►  NestJS modular monolith (src/Dims.Api)  ──►  PostgreSQL (Prisma)
                                     │
                                     ├─► PDF (pdfkit), Excel (exceljs)
                                     ├─► Blob storage for documents (Azure Blob or local disk)
                                     └─► scheduled jobs: reservations, escalations, reminders
```

## Stack

TypeScript, NestJS, Prisma, PostgreSQL, React 18, Vite, Vitest, Playwright (e2e), pdfkit, exceljs, Azure App Service, Azure Blob Storage, Entra ID.

## Running locally (synthetic data)

```bash
npm install && npm --prefix src/Dims.Web install && npm --prefix src/Dims.Api install
npm run dev                         # web front end with hot reload
```

API and database:

```bash
cp src/Dims.Api/.env.example src/Dims.Api/.env     # point DATABASE_URL at a local Postgres
cd src/Dims.Api && npx prisma migrate deploy && npx prisma db seed
```

The seed data in `seed/` is fully synthetic, including customers, assets and people. `master-data/approval-matrix/` contains a synthetic approval matrix.

## Tests

| Suite | Result on this public copy |
|---|---|
| Web (Vitest) | 971 / 972 passed |
| API (Vitest against PostgreSQL) | 945 passed, 2 failed, 55 skipped; 3 spec files cannot load |

Expected failures:

- The web failure is date-dependent and also fails on the original code.
- The API failures need business files that were not published: the v2 approval matrix, the demo inventory upload sheet, and the office letterhead.

## License

MIT. See [LICENSE](LICENSE). Product and design notes are in [`docs/`](docs/), starting with [`docs/journeys/`](docs/journeys/).
