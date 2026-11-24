# ADR-0003 — NestJS and PostgreSQL, not ASP.NET Core and Azure SQL

Date: 18 August 2026
Status: Accepted
Supersedes: nothing. Amends the stack assumption in DIMS-ARC-001 v0.2 section 15.

## Context

The Architecture Blueprint recommends a C# stack: an ASP.NET Core modular
monolith over Azure SQL with EF Core. It also says, in section 15, that "the
structure below assumes the recommended C# stack; the NestJS equivalent maps
one-to-one" — so a Node implementation was anticipated, not excluded.

Two things decided it in practice.

**The .NET SDK is not available on the build host.** A stack that cannot be
compiled, run or tested where the work happens is not a stack, it is a plan.
Blueprint section 18 is emphatic that the concurrency tests "must run against a
real SQL engine, not an in-memory provider. This is non-negotiable." Choosing a
toolchain we cannot execute would have meant shipping those tests unrun, which
is the precise failure the section exists to prevent.

**Every mechanism the blueprint depends on exists in PostgreSQL.** The two
critical designs are database features, not application code:

| Blueprint requirement | Azure SQL | PostgreSQL |
|---|---|---|
| Reservation exclusivity (§7) | `CREATE UNIQUE INDEX … WHERE Status = 'Active'` | partial unique index, identical syntax |
| Numbering row lock (§6) | `UPDLOCK, HOLDLOCK` on the counter row | `SELECT … FOR UPDATE` |
| Decimal money (C-5) | `decimal(18,2)` | `numeric(18,2)` |
| Append-only audit (AP-5) | `DENY UPDATE, DELETE` | table grants, plus triggers |
| Transactional outbox (C-4) | table + poller | same |

Neither critical design loses anything. The reservation index is the same
construct under a different vendor name, and the row lock is a closer fit than
Azure SQL's hint syntax.

## Decision

Build the API as a **NestJS modular monolith in TypeScript, over PostgreSQL,
with Prisma** for schema and migrations.

Deploy to **Azure Database for PostgreSQL Flexible Server**, not Azure SQL.
Both are first-class Azure services available in the Acme tenant, both
support private endpoints and Entra authentication, and both are covered by the
same backup and geo-replication posture the blueprint assumes.

Everything else in the blueprint is unchanged and is followed literally: the
modular monolith (AP-6), one transaction per use case opened in the application
layer (C-2), hand-written SQL for allocation and reservation rather than ORM
convenience (C-3), no side effects inside a business transaction (C-4), a single
audit writer (C-6), configuration read from the database (C-7), and the
domain layer with no I/O (C-1).

The front end is unaffected. It was already React + TypeScript + Vite per
section 15, and now shares its language and its domain vocabulary with the API.

## Consequences

**The critical designs are proven rather than asserted.** The numbering and
reservation tests run against a real PostgreSQL on every test run. They already
earned their place: the first run surfaced a genuine defect — a unique violation
aborts the enclosing PostgreSQL transaction, so the code that looked up *who*
held the contested asset was itself failing, and every loser of a race would
have received an opaque error instead of "reserved by Gogan Boylan 14 minutes
ago". The fix was a savepoint around the insert. That bug would have reached
production under any stack; it was found because the test could run.

**Prisma does not model partial unique indexes.** The reservation index lives in
raw migration SQL, and Prisma reports its violation as an unknown error carrying
SQLSTATE 23505 rather than as P2002. `isUniqueViolation` in
`infrastructure/prisma.service.ts` handles both shapes, and the reason is
commented there, because it is not obvious and someone will otherwise
"simplify" it.

**The delivery team's language changes.** The blueprint names Josiah Dearbhla
and colleagues as the delivery team; if that team is C#-first, this trades their
fluency for a toolchain that runs here today. That is a real cost and it is the
one part of this decision worth revisiting with them. The mitigation is that the
structure maps one-to-one as the blueprint says: `Dims.Api` modules, a pure
`domain/` folder, and the same table names, so a port to C# later is mechanical
rather than a redesign.

**Azure SQL-specific tooling does not apply.** Anything in the blueprint that
assumed SQL Server operationally — DMVs, Query Store, SQL Agent — needs its
PostgreSQL counterpart: `pg_stat_statements`, and the ageing and outbox jobs run
in-process on a scheduler rather than as SQL Agent jobs.
