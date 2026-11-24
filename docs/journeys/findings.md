# Findings register

[← back to the journeys](README.md)

Every finding from the walk of 20-Sep-2026, with an id. Commits in this pass
name the ids they close, so this file is how "is it done yet" gets answered
without reading a diff.

**Where** names the root cause, not the symptom. Several entries in the same
cluster share one cause, which is the point of writing it this way: fixing
`app/cache.tsx:205` closes six duplicate network requests, not one.

| Severity | Meaning |
|---|---|
| **S1** | Misleads or blocks the process, loses data, or exposes something it should not |
| **S2** | Costs a question or a redo |
| **S3** | Polish |

**Status** is one of: `open`, `done` (with the commit), or `deferred` (with a
reason — a deferral with no reason is just an open finding in disguise).

---

## Security and data integrity

| id | Finding | Where | Sev | Status |
|---|---|---|---|---|
| SEC-1 | Any signed-in user can read any case, its documents, its actions, any request, any attachment file, and every printable sheet | `cases.module.ts`, `requests.module.ts` | S1 | **done** — `@OwnerOr` on every read |
| SEC-2 | The admin controller has no class-level `@Roles`: master data, audit, settings, whereabouts, ageing and the chase board are open to every authenticated user | `admin/admin.module.ts` | S1 | **done** — class-level `@Roles`, Finance widened per handler |
| SEC-3 | Ownership is checked by hand in four different shapes across eleven places, and `raisedByUserId` is honoured in two of six | `cases.service.ts`, `requests.service.ts` | S1 | **done** — one `assertMayAct`, all ten sites |
| SEC-4 | Three raw query strings are cast straight into Prisma enums, so a typo is a 500 rather than a 400 | `common/queries.ts` | S2 | **done** — the three enum casts. *Fifteen handlers still read `@Query` as a bare string; those are strings and cannot 500, so they wait for the paging work.* |
| SEC-5 | Four copies of `esc()`, and the docket HTML one omits `"` while interpolating database strings into attributes — its `href` was not escaped at all | `domain/html.ts` | S2 | **done** — one escaper, plus `safeHref` |
| DATA-1 | **There is no Azure Blob driver**, although the storage service is written as though there is. Every uploaded document and every generated challan lives on the App Service instance disk, which does not survive a restart | `infrastructure/storage.service.ts` | S1 | **done** — an Azure driver behind the same interface, write-once on both sides, verified against Azurite through the real `StorageService`; `/health` says which store and whether it answers; 67 local documents copied and hash-checked by the migration script |
| DATA-2 | Filesystem writes happen inside database transactions — one of them inside the numbering lock, on the approval path | `cases.service.ts:1270,1818` | S2 | partly done — *an upload that rolls back now sweeps its own blob. The challan is still written inside the numbering lock; the write-behind is the remaining half.* |
| DATA-3 | Upload filenames are stored latin1-mangled: a real one reads `Signed Sales Evaluation Agreement ç»å (4).png` | `domain/uploads.ts` | S2 | **done** — repaired on the way in, RFC 5987 on the way out. *Rows written before this still carry the mangled name; a repair migration is DATA-4 work.* |
| DATA-4 | Product descriptions carry CSV-doubled quotes (`PEEK TUBING GREEN 0.03""ID`) and mangled symbols (`DDSEQÂ¿¢`); customer "city" holds locality and city together (`Parel, Mumbai`), which is why nearness ranking can never match Mumbai stock | asset-register and customer-master imports; `Product.description`, `Customer.city` | S2 | **done** — `domain/text-clean.ts` cleans on the way in (seed and import) and `scripts/repair-master-text.ts` repairs what is stored, writing an `AuditEvent` per change. Six descriptions and 325 cities on the development database; 0 left wrong. |
| DATA-5 | Notifications outlive the thing they were about — 2,833 orphans locally — and the bell counts all of them | `InAppNotification`, `notifications.controller.ts` | S2 | **done** — each kind says whether it is work or news, and the badge counts the work: the panel still says how many there are in all. `pruneNotifications` runs nightly under the lease and takes orphans, notices read more than ninety days ago and outbox rows sent that long ago — never an unread one, however old. Opening the case a notice is about reads every notice about it. *2,833 of the development database's 3,020 notices are orphans left by test runs; `npx tsx scripts/notice-hygiene.ts --apply` clears them, and DATA-6 stopped new ones being made.* |
| DATA-6 | The test suite runs against the development database, burns the statutory series and leaves its rows behind | `src/Dims.Api/.env`, `test/*.spec.ts` | S2 | **done** — `c9e2cee` |

## Process and flow

| id | Finding | Where | Sev | Status |
|---|---|---|---|---|
| FLOW-1 | The primary action was whatever the API listed first, so the stay action `LOG_SERVICE_CALL` became the big green button at every stage | `domain/journey/nextStep.ts`; API `LegAction.kind`/`priority` | S1 | **done** — the server says which kind each action is and where it sits; peers offer no default |
| FLOW-2 | After the return is raised the requestor could no longer record the de-installation — the action lived on the forward leg — while the page said their part was done | `domain/leg-actions.ts` (`targetLegId`), `domain/journey/nextStep.ts` | S1 | **done** — offered on the return, recorded against the forward leg |
| FLOW-3 | "Demo finished" and "Send it home" are two decisions for one act, and the sentence between them was not true | `domain/journey/owed.ts`, `Request.tsx` | S1 | **done** — "Finished — where next?" asks one question with three answers; the sentence after each of them is the thing that actually happened |
| FLOW-4 | Two sources of "what’s next" disagreed on one screen: the toast said send the docket, the page said record the e-way bill | `Move.tsx` toasts, `domain/desk.ts` | S1 | **done** — a toast says what happened; only the page says what is next, with a guard |
| FLOW-5 | The review reveals one wall at a time; "Pick a different unit" is a dead end when every unit is out; nothing tells anybody a request has been stuck for 31 days | `domain/review.ts:453 passReason`, `Review.tsx UnitPicker`, no chase rule on request age | S1 | **done** — the button names the first wall and the rest are listed under it; a line with nothing free says why and offers the hold instead of a greyed picker; a booking nobody has moved for a week joins Running late and is counted apart |
| FLOW-6 | The planned demo date and return date typed in the wizard are never shown again — the card reads `requiredByDate`/`returnByDate`, the wizard writes `demoDate`/`expectedReturnDate` | `domain/wizard.ts createBody`, `RequestCard.tsx:104`, API request projection | S1 | **done** — `plannedDemoDate` / `plannedReturnDate` on the request; the card leads with the plan and swaps to the promise once one exists |
| FLOW-7 | The docket falls back to the requestor silently when the warehouse has no mailbox; the requestor's papers are ticked by default; no warning when a consignment over the threshold has no e-way copy | `cases.service.ts docketRecipients`, `Move.tsx DocketForm`, `previewDocket` | S1 | **done** — the preview names the recipient and says why; the desk’s papers start ticked and a requestor’s says "ours, not the courier’s"; a send refuses until its warnings are named, and the manifest records which were waved through |
| FLOW-8 | "Sent with the docket" is shown on papers attached after the docket went | `ui/Papers.tsx:290` — the flag is per-leg, not per-attachment | S1 | **done** — `DocketSend` / `DocketPaper`: what went, when, to whom, by hash. A movement older than the manifest says "probably" |
| FLOW-9 | The rail means two different things in two places: the desk rings the stop just reached, the requestor rings the next one | `domain/route.ts` vs `domain/requestor.ts draw()` | S2 | **done** — one ring semantic (`done`, `next`, `todo`, `bad`), held by a table over every status |
| FLOW-10 | "Needs you" holds abandoned drafts; the shipping queue carries no age; holder actions appear before dispatch. *The "near the limit" wording for a case past it is fixed — `4c06af8`.* | `domain/requestor.ts verdictForRequest`, `domain/today.ts chipForLeg`, `Move.tsx holderActions` | S2 | **done** — drafts get a quiet pile with their age and a bulk clear; a dispatch waits out its transit days before it becomes a question |
| FLOW-11 | An approval waited 30 days with only a delegate copied; a case 51 days past the limit has been chased once. There is no escalation ladder | `jobs.module.ts`, `domain/attention.ts`, matrix `escalateAfterHours` | S1 | **done** — `chaseApprovals` asks again once a day and widens who hears: approver, then the delegate after two days, then the desk after five. The statutory alert stops saying the same thing on day one and day fifty-one. *An invoice recorded against a breached case is still open question 9.* |
| FLOW-12 | The onward-move owner picker renders 55 people as chips with no search; the wizard does not default the division from the account; GSTIN and phone accept anything; the place picker exists and is not wired | `OnwardMove.tsx`, `Wizard.tsx`, `domain/wizard.ts blockerFor` | S2 | **done** — Where asks one question and reveals the rest once it is answered; customer rows carry the street and the GSTIN tail so two sites of one name can be told apart; the pin code offers the master's own city/state triples; GSTIN, mobile and pin are checked for shape; the division comes off the account, and off the person when the desk raises it for somebody else; one `PersonPicker` replaces a fifty-five-name select |

## Interaction and accessibility

| id | Finding | Where | Sev | Status |
|---|---|---|---|---|
| UX-1 | A click outside a sheet discards everything typed into it. No focus trap, no focus restore | `ui/Sheet.tsx:226-256`, `ui/Viewer.tsx:97` | S1 | **done** — a dirty guard that asks only when there is something to lose, plus a focus trap with a layer stack and focus restore |
| UX-2 | Escape stops working once a PDF iframe has focus — the listener is on the parent window | `ui/Viewer.tsx:84-90` | S2 | **done** — the viewer opens with focus on Close and listens on the panel |
| UX-3 | Approval rows collapse to "R…" at 375px. **Measured cause:** below 480px the row hides `.av` with `display:none`, which takes it out of grid auto-placement, so the title — the only child with no placement of its own, because it had no class to place it by — landed in the 34px lead column. | `styles/app.css`, `ui/Row.tsx` | S1 | **done** — `4c06af8` |
| UX-4 | Bell notice titles are white on white. **Measured cause:** `.res` sets a background but no colour, so it inherits `#FFFFFF` from the dark header bar it lives inside. Escape and `aria-expanded` added in the same commit. | `styles/chrome.css`, `shell/Bell.tsx` | S1 | **done** — `4c06af8` |
| UX-5 | Labels are not tied to their inputs (`Field` renders a `<label>` with no `htmlFor` and does not wrap); placeholders used as labels; row links and bucket buttons have no accessible name; tabs and search have no keyboard semantics; no skip link; errors announced politely rather than assertively | `ui/Form.tsx:31`, `ui/Row.tsx`, `ui/Tabs.tsx`, `shell/Search.tsx`, `ui/Toast.tsx` | S2 | mostly done — labels tied to inputs via `useId`, `Field as="group"` for chip sets, tabs and search given real keyboard semantics, a skip link, errors as `role="alert"`. *Row and bucket accessible names remain.* |
| UX-6 | No `document.title` per screen, no scroll restoration on Back, no focus management on navigation | `app/router.tsx` | S2 | **done** — `document.title` per screen with a detail on deep ones, scroll restored on Back, focus moved to `<main>` |
| UX-7 | Seven look-up screens render a false all-clear while still loading | Ageing, Chase, Dockets, Mailbox, Audit, Settings, Bottlenecks | S2 | **done** — twelve headings take a `loading` flag, every screen passes it, and `guards/loading.test.ts` holds both properties |
| UX-8 | The warehouse's full legal name three times per screen; the same date three times; a toast repeating a panel word for word; two controls labelled "Not yet" in one sheet; "DEMO · not installed" on a return leg; seconds on a 90-day countdown; mailbox tiles capped at 10 against a heading of 51 | many | S3 | **done** — the countdown reads in days until the last week; a return leg says the demo is finished rather than not installed; the mailbox counts the table rather than the page; the return date is said once; the draft-saved toast that repeated a panel word for word is gone. *Short place names were already applied through `journey/names.ts`.* |
| UX-9 | The catalogue row truncates its facts to one letter; "all 3 free" and "1 free" on the same row; an unlabelled ₹10,000; an empty catalogue with no way to browse | `Wizard.tsx WhatStep`, `productLine` | S2 | **done** — the catalogue row is a selection rather than a link: a box on the left, no chevron, a green ground when chosen, a bar below counting what is in the basket, and a properly disabled row with the reason where the count would be. One honest count (the near one leads, elsewhere is a footnote), facts that wrap instead of truncating, and 25 rows with two category chips before a word is typed |

## Performance

| id | Finding | Where | Sev | Status |
|---|---|---|---|---|
| PERF-1 | A cold load fetched the two big lists **six times each** — sixteen requests where six would do. The counts provider went round the cache, inside an effect keyed on the version counter every fetch bumps | `app/store/counts.ts`, `app/store/keys.ts` | S1 | **done** — measured 16 → 6, no duplicates |
| PERF-2 | Unbounded list endpoints, polled every 60 seconds; five screens loaded the whole case list to render one case | `GET /cases`, `/admin/follow-ups`, `/dockets`, `/admin/ageing`, `/admin/utilization` | S1 at scale | mostly done — measured on 313 cases: `GET /cases` was **887 KB**, of which 763 KB was the 256 cases that are shut and reach no pile anywhere. The lists take a `status`, and the desk asks for the live slice: **124 KB**, 47 ms. Today plus the sidebar counts went from 1.39 MB to 251 KB raw (108 KB → 25 KB on the wire), and it stops growing with history. *Paging proper — an envelope with a total, for the browse screens — is the remainder, and `GET /dockets` (903 KB) is the one that needs it first.* |
| PERF-3 | No compression anywhere; hashed assets served with `max-age=0`; no cache policy on JSON; `X-Powered-By` leaks | `src/main.ts` | S2 | **done** — measured 48,929 B → 5,716 B on the case list, 435 KB → 135 KB on the bundle; a year on hashed assets |
| PERF-4 | Missing indexes, and no trigram index behind any of the `ILIKE '%…%'` searches | `prisma/schema.prisma` | S2 | **done** — 27 indexes including 15 trigram, plus `scripts/explain.ts` to check the planner agrees |
| PERF-5 | Applying an import runs ~5,700 sequential upserts inside one 15-second transaction | `imports/import.service.ts:582,150-172` | S1 | **done** — measured first: 6,000 rows took **14.4 s** to insert and never finished updating, blowing the 15 s transaction timeout half way through a master refresh. `infrastructure/bulk.ts` writes them as one `INSERT` per thousand and one parameterised `UPDATE … FROM (VALUES …)` per five hundred: **776 ms** and **420 ms**. One transaction still, so it is still all-or-nothing |
| PERF-6 | One request per keystroke on five screens; `/products` runs the full slot-ranking pipeline each time; an N+1 in the review panel; an identity lookup on every request | `app/store/search.ts`; `catalogue.module.ts`, `requests.module.ts`, `common/identity.ts` | S2 | partly done — *the six searches settle before they ask: eight letters, one request. The API-side N+1 and the identity lookup are still open.* |
| PERF-7 | The jobs have no leader election and the outbox is drained per instance, so a second instance means duplicate reminders | `jobs/jobs.module.ts`, `infrastructure/outbox.service.ts` | S1 on >1 instance | **done** — a `JobLease` row with an expiry (not an advisory lock: Prisma pools connections, so the lock outlives nothing), and an outbox that claims rows with `FOR UPDATE SKIP LOCKED`. Proved by taking the claim back out and watching every message go twice. |
| PERF-8 | One 424 KB bundle with no code splitting, fonts fetched from a CDN, 220 inline style objects | `vite.config.ts`, `index.html`, screens | S3 | partly done — *129 of the 219 inline style objects were a single top margin and are now `.mt-*` classes (ratchet: 92). Code splitting and self-hosted fonts remain.* |

## Maintainability — the repeated implementations

Counted during the survey. These are the reason a change to one idea is a
twelve-file commit.

| id | Cluster | Copies | Status |
|---|---|---|---|
| DUP-1 | Leg-status → group sets, in the SPA | 14 sets across 4 files; **3 of them disagreed** | **done** — one phase map in `domain/journey/status.ts`, with a guard against a second |
| DUP-2 | "Which leg is the live one", in the API | 6 implementations, 3 different terminal sets | open |
| DUP-3 | Chip builders | 10 | open |
| DUP-4 | Rail builders, plus stop-detail closures | 6 + 3 (one builder is dead code) | **done** — `journey/rail.ts` and `journey/stations.ts`; the dead builder and `route.ts` are gone |
| DUP-5 | Sheet bodies that bypass `useForm`; two identical `MailBody` components | 9 + 2 | open |
| DUP-6 | Verb and label tables that disagree with each other | nextStep / remedy / desk / today / chase ×2 / carriers ×3 | **done** — `journey/words.ts` is the only verb table, and a test reads the API’s own step list so a refusal can never name an act with no button |
| DUP-7 | Day arithmetic and thresholds | SPA 5 helpers + 6 thresholds; API 2 + 3 + 6 raw + 2 midnight | **done** — `journey/time.ts` holds the only day in milliseconds and the only thresholds |
| DUP-8 | Leg and case → DTO mappers, in the API | 6 + 5 | open |
| DUP-9 | Error codes as bare string literals | 50+, no registry | open |
| DUP-10 | Email composers built from copy-pasted skeletons | 4 | open |
| DUP-11 | Ownership checks | 4 shapes | open |
| DUP-12 | HTML escaping / CSV quoting / paged-query parsing | 4 / 2 / 3 | open |

---

## The visual pass — what the owner found, and what it cost

Four rounds of screenshots against the running product, between 21-Sep and the
commits above. They are here because three of them were not design opinions at
all: they were defects that every automated gate had passed over.

| # | What was said | What it was |
|---|---|---|
| V-1 | "Selecting the first item seems like a dead click (which it is not)" | The catalogue was built out of the *link* row. Pressing one added an instrument to a basket four hundred pixels below the fold and changed nothing on the row itself. `ui/Pick.tsx` |
| V-2 | "The attachment pop-up opens behind the parent pop-up" | Both layers sat on `.backdrop` at `z-index: 50`, so the later one lost on source order |
| V-3 | "After clicking any status on THE ROUTE and closing, the scroller freezes" | `useLockScroll` saved and restored `body.style.overflow`; with two layers the restore order depended on React's cleanup order and left the page locked with nothing on screen to explain it |
| V-4 | The circled empty box beside GST % | An input, drawn outside its cell and off the card. `width: auto` on an input is its size attribute — about 205px — not its container |
| V-5 | "Typing the first word in Why it differs takes the user to the next tab" | `firstOpen` was recomputed every render, so filling the rate turned the tile green, moved the fallback to the next tile and unmounted the panel the cursor was in |
| V-6 | "The breadcrumb allows skipping a step" | Every step was a link, so Send was reachable from the first question |
| V-7 | "Nearest Patna first" on a step that had not asked where it was going | The catalogue read the *destination*, a later answer, out of a form held in the tab from an abandoned session |
| V-8 | "Too much air, and the checkbox is not required" | A single choice drawn with the multi-select control: eight directory rows at 15.5px with a box each, pushing every remaining field off the screen |
| V-9 | "Wherever we show location it is still confusing" | A city on a screen means at / going to / coming from, and all three were drawn identically |

And four class-name collisions surfaced while fixing them — `.facts`, `.pick`,
`.tk`, `.why` — each of which is two components sharing a word in a flat
namespace. `src/guards/styles.test.ts` now reads both stylesheets for borrowed
names, and `src/guards/copy.test.ts` reads the tests and the stylesheets for
bytes nobody can see, which has now caught three.

## The simulation, and what it saw

`npm run simulate` drives one instrument the whole way round through the calls
the screens make. Three defects came out of the first honest run and are fixed:
a leg taking its origin from a *cancelled* predecessor (`Bhatinda -> Bhatinda`
for an instrument that had never been to Bhatinda), a closed case still
offering "Open the movement" under a footnote contradicting its own clock, and
the approver's queue being the only list in the app with no place on it.

Five more were experience rather than defect. All five are now closed.

| | What a person met | What it does now |
|---|---|---|
| F-1 | **Booking a unit standing in the field silently joined somebody else's case.** The documented rule, and the requestor who raised it then could not confirm their own delivery: `NOT_YOUR_CASE`. | The catalogue row says which case a booking from there would join and whose it is, before the press. And whoever has a booking on a case owns the movements they raised: the case's requestor stays whoever it was, but a case is one instrument's journey and more than one person can have put it somewhere. |
| F-2 | **Sales Admin could not see an approval they had just sent.** `GET /approvals` is scoped to the signed-in approver, so the desk had no list of what was waiting with whom. | The row names them: "With Feargal Butala · 4d". The name was on the row's own facts the whole time and was not being said. The desk is who gets asked where somebody's instrument has got to, and "with the approver" is the one answer that does not help. |
| F-3 | **A case with six movements was six full rails**, stacked, each about 250 pixels of ticks. | The movement still going keeps its rail; the ones that are over fold to the line a finished case is read for — "Chennai to New Delhi · left 17-Jul · arrived 20-Jul" — with every stop one press away. |
| F-4 | **The requestor's hub counted withdrawn requests as "Done".** Eleven done, seven of them refused. | "Not going ahead" is its own pile, the way half-written drafts became one: a booking that never happened is not the same shelf as an instrument that came home. |
| F-5 | **The bell panel** was twelve rows, newest first, work and news alike, three of them about the same booking. | Two sections — what needs you, then what happened — and one row per thing, with "· 2 more about this" behind the newest. `domain/notices.ts`, and a browser test that reads the title's contrast ratio rather than its hex, because white-on-white is the fault that shipped. |

The master-data defects show up here too and are unchanged: a row reading
`at INDIA`, and `GOVINDPURI NEW DELHI` where a locality and a city belong in
separate columns.

## What is still open, as four initiatives

Where they stand after this pass:

| | | |
|---|---|---|
| **A** one implementation of each idea | three of eight clusters | `liveLegOf`/`openLegOf`, the error-code registry, ownership — done. The DTO mappers are half done and the rest are named below. |
| **B** scale | four of five, and the biggest one twice | The docket list, the case list, the review panel's N+1, the identity lookup and the bundle. Self-hosted fonts are a decision about the repository, not a piece of work. |
| **C** proof it keeps working | all but CI | Twenty-two seeded cases, sixty-two browser tests, no skips. |
| **D** the document store | blocked | On a storage account for UAT — open question 7. |



Everything below is known, measured and deliberately not done. Grouped by what
it would take rather than by symptom, because none of them is a single commit.

### A. One implementation of each idea (DUP-2, 3, 5, 8, 9, 10, 11, 12) — **three clusters done**

Eight clusters, all in the API except one. The pattern in each is the same: a
rule that lives in six places and disagrees with itself in two of them.

**`liveLegOf` / `openLegOf` / `standingLegOf` — done.** The same reversed
`find` was written out by hand at six sites, and the sets inside them did not
agree: five excluded `GRN_RECORDED` and one did not, with a comment on the odd
one out explaining exactly why — "a case sitting received and unclosed needs a
row too, and its last leg is a GRN".

Both readings turned out to be right. They answer two different questions, and
writing them inline six times is what made a distinction look like a bug:

- **`openLegOf`** — what still has something to do. Can answer *nothing*, and
  should: a closed case has nothing open, and a board that draws a row for it
  is inventing work.
- **`liveLegOf`** — what tells the story. Keeps a received leg, and falls back
  to the last one, because a case always has a story.

`TERMINAL_LEG_STATUSES` already existed in `leg-state-machine.ts` and was used
by nothing but a test; `SUPERSEDED_LEG_STATUSES` is the four it differs from by
one. A test scans the source and fails on a seventh hand-written copy, with the
one legitimate exception named and explained.

**The error-code registry — done.** Seventy-nine codes typed out as bare
strings at ninety-nine sites, with no table anywhere. Three things follow and
all three had happened: a typo compiles and produces a code no client can match
on; the same situation gets two names in two files; and the HTTP status is
whatever the constructor defaulted to, which is why **`NOT_FOUND` answered 409
Conflict**.

`domain/codes.ts` is the table and `DomainCode` is its type, so
`new DomainError('ALREADY_SUBMITED', ...)` no longer compiles. Conflict stays
the default because most refusals are one; the exceptions are named with a
reason. A file DIMS will not take is a **400** — nothing about the state of the
world disagrees with it — and so are the thirteen other "what you sent is not
acceptable" codes; a used approval link is a **410**; not found is a **404**.

That moved the SPA too, and in the right direction: `isRefusal` judged by
status, so a 400 or a 410 would have stopped landing beside the button that
caused it and started arriving as a toast saying something went wrong. It reads
the code now — a refusal that names a rule is one whatever it answers with.

Two tests recorded the old statuses and were updated with the reason in the
diff, which is what a test that records behaviour is for.

Left in A: the **DTO mappers** (six leg and five case shapes, now further along
after B's lean leg), the chip builders, the sheet bodies, the verb tables, the
day arithmetic and the email composers.

No user-visible change, which is exactly why it wants planning rather than
opportunism — the goldens in `test/projections.spec.ts` are what make it safe.

### B. Scale (PERF-2 remainder, PERF-6, PERF-8) — **mostly done**

Four of the five, each measured before and after.

- **`GET /dockets` is 40% smaller.** Every paper's name, size, hash and upload
  date rode on every row — 42% of a 903 KB response for 583 shipments, and
  none of it drawn until somebody opens a row. The row carries a count;
  `GET /dockets/:legId/papers` is what opening one asks for. Measured on the
  scenario database: 32,949 → 19,890 bytes.
- **The review panel asks once.** A `findMany` per line inside a `Promise.all`,
  which reads as parallel and is a query per row.
- **The signed-in person is held for thirty seconds.** `IdentityGuard` runs
  before every handler, so the row was read six times on a cold screen and
  again on every poll. `common/ttl-cache.ts`; misses are never cached, so
  somebody newly added can sign in at once, and `forgetPerson` is the seam for
  the day a role changes through a request rather than through the seed.
- **The bundle is split.** One 461 KB file shipped the whole desk — the audit
  log, the chase board, the master data tables — to a salesperson who has none
  of those screens in their sidebar. Every screen is fetched when somebody goes
  to it, and the library is a chunk of its own so it outlives a deployment in a
  cache. A requestor's hub now pulls **256 KB** (107 app + 139 library + four
  small chunks) and none of the desk's; a browser test weighs it, and weighs
  the *bodies* rather than reading a `content-length` this server does not
  send — the first version of that test passed at a ceiling of 1 KB.

Still open: **self-hosted fonts**. Two woff2 files under the SIL Open Font
Licence, vendored into the repository, which is a decision about what belongs
in it rather than a piece of work — see `master-data/README.md` for the
precedent. Until then the two families come from Google's CDN and a blocked
network falls back to Georgia and Segoe.

Then the database was filled to **304 cases / 578 legs / 1,747 papers** — the
size the original measurements were taken at — and measured again. `/dockets`
came out at **539 KB against the recorded 903 KB**, which is the 40% the small
database predicted. But the biggest number on the desk turned out to be
somewhere else:

| | raw | rows |
|---|---|---|
| `GET /cases` (all) | **927 KB** | 304 |
| `GET /cases?status=open` | 115 KB | 48 |
| `GET /requests` | 828 KB | 325 |
| `GET /dockets` | 539 KB | 578 |

Three quarters of that 927 KB is `legs` — every movement of every case, with
all thirty-eight fields, when the list draws one. And the only screen asking
for all of them is **Cases**, which has a Closed pile: it loaded every case
ever to put a number on that tile, and 811 KB of the 927 was the pile nobody
had opened. It asks for the open ones now and for the closed ones when
somebody presses Closed; `GET /cases/count` answers the tile. Opening the
screen went from ~60 KB over the wire to 26 KB, and the gap widens with every
case that closes, which is the point — the open set is roughly constant.

Then the **lean leg**, measured at the same 304 cases / 578 legs:

| | before | after |
|---|---|---|
| `GET /cases` (all) | 926,714 | **693,570** |
| `GET /cases?status=open` | 115,476 | **89,948** |

Thirteen fields left the list and one arrived. Who the docket reached, the
carrier's token, the boxes, the weight, the pickup contact, the note somebody
wrote on a release, every paper's type code: all of that belongs to the
movement page, and no list has ever asked for it. `case-views.ts
LIST_LEG_FIELDS` is the list, `CaseLegRow` is its half in the SPA, and because
`LegSummary` is a superset the shared domain functions take the narrow shape —
so a list screen that reaches for `docketTo` stops compiling.

The one that arrived is `challanDate`, and it is a fix rather than a cost:
`LegSummary` has always declared it and `GET /cases` has never sent it, so
every list row held `undefined` behind a type that said `string | null`. What
read it is `lastStamp`, which answers "how long has this sat there" — and for
a movement with a challan drawn and no wheels yet it fell through to nothing.
`pickupRequestedAt` was the other undeclared one and went the other way: only
a rail reads it, and a rail is drawn on a movement.

The Cases screen now opens on **90 KB** where this pass began at 927 KB.

Left after that: the **paging envelope** on `/dockets` and on the closed-case
list, which two reductions have bought room to postpone. Legs are still 66% of
what remains, because a list sends every leg and draws one — the next cut is
one compact live leg, and it wants the same care this one had.

A volume database is a measuring instrument and not a place to work: it holds
every bookable instrument, so five lifecycle tests that need to book one fail
on it. The seed says so when it finishes.

### C. Proof it keeps working (plan parts C and D) — **all but CI**

`e2e/` exists and runs: twenty-four tests, two widths, green run after run.
They hold down exactly the things people found by looking — the itinerary's two
ends on one line, the paper in front of the sheet, the scroll coming back, the
rate boxes inside the card, the review panel staying under the cursor, the
breadcrumb refusing to walk past Continue, and the approver's queue being
readable at 375. `npm run e2e`; `e2e/README.md` says what it needs.

`scripts/simulate.ts` is the other half of the same idea from the API side: one
instrument the whole way round — Chennai, a customer, released, onward to a
second, home, GRN, closed — through the calls the screens make. It found three
defects on its first honest run.

axe runs on the four screens the product is used on (serious and critical
only) and found two real contrast failures the moment it was pointed at them: a
teal place name at 4.4:1 against the green ground a settled case wears, and the
itinerary's FROM/TO label at 3:1 on white. Both fixed. The budgets are there
too — a handful of calls per screen, nothing asked twice, nothing at all while
the tab is hidden.

The **scenario seed** (`prisma/scenarios`) now makes the database both suites
stand on: twenty-two cases, one resting at every stage of a booking plus the
three endings that are not on the main line — withdrawn, turned down, sent on
to a second customer — and one review whose product the rate master has never
covered, which is the only way to get an empty HSN box on the screen. Every one
is walked through the real API, so each carries its events, its audit rows, its
generated challan and the notices that went out. Twenty seconds for the lot;
`docs/scenarios.md` says what is in it and `e2e/scenarios.json` is its machine
twin.

The specs name a stage now (`at('reviewed')`, `scenario('S19')`) and **fail**
with the command to run when the database does not hold it. There are no skips
left in the suite.

Building it turned up four more defects, none of which any suite could have
caught before it existed:

- **the scenario seed's documents were invisible to the API.** The local blob
  root was `__dirname/../..`, right for `dist/` and one level short for
  `dist-scenarios/`, so every challan the seed drew went into a directory the
  running server never reads. Anchored to the package root, found rather than
  counted.
- **a fresh test database collided with the last run's documents.** A document
  of record is written once and the store refuses an overwrite, correctly — but
  the test database lives in tmpfs, so recreating it restarts the numbering at
  1 and challan number 1 was already on disk. The test world now keeps its
  documents in `.storage-test`, and a reset takes them with it. The suite only
  ever got away with it because its series carries a TST prefix, which changed
  the file name by accident; the seed marks the series itself now, sharing the
  rule with `test/global-setup.ts`.
- **a return docket travelled lighter than the trip out.** The seed sent it
  with the e-way copy and no waybill slip, and the send refused it. The refusal
  was right — there is nothing special about a return — so the seed does what a
  desk should do rather than teaching the refusal to be waved through.
- **eight customers lived in the wrong city.** "New Delhi Delhi" read as the
  city *Delhi* with New Delhi as its locality, and four Goan customers as the
  city of *Goa*: a trailing name that is both a place and a state was always
  taken for the city. Only "New Delhi" and "New Chandigarh" are cities whose
  name ends in a state's; a bare one at the end of a longer value is a state.
  Caught by the round trip, which is the sharpest test there is — a parse that
  disagrees with its own inverse is wrong somewhere.

The remaining journeys are specs now, and the suite is **fifty-five tests**:

- **the refusals** — the dispatch that will not run before the docket has gone,
  the review that names the walls behind the first one, somebody else's booking
  answering "could not be found" rather than "you may not", and the onward move
  with nowhere to go. Each is a seeded case resting against that wall.
- **one act to finish** — three answers to one question, and no two buttons in
  that sheet reading the same. The old one had two saying "Not yet", meaning
  opposite things.
- **every route, opened cold** — all twenty-three, as somebody allowed there,
  driven off `ROUTES` itself so a route added without a thought for cold
  loading fails on the day it is added.

Opening the seeded database and looking at it found three more:

- **a movement home read as free to move.** The rule that spots an onward leg
  looked at the leg number, and a return is the second leg too, so a trip home
  with its challan drawn wore "Free to move, at New Delhi" when it was being
  packed for Chennai. Direction decides it now. The row also lost its far end:
  the pin took the *case's* city for both meanings, which coincides with the
  destination on the way out and is the origin on the way back, so the desk
  queue showed one end of every journey home.
- **"checked by Arjun Pike", under Sales Admin, on Arjun's own page.**
  `heldBy` is read off the reservation, because that is where a desk claim is
  recorded — but a requestor who picks a specific unit holds one from the
  moment they submit, and the review only promotes it. Nobody at the desk
  having claimed it is a true answer; the wrong name is not.
- **the paperwork arrived a month after the truck.** Every step of the seed's
  walk takes a date, so the dispatch and the arrival landed where the story
  said; the four stamps the API writes for itself did not, and a finished case
  read "approved 21-Sep · on its way 16-Aug".

The volume database is no longer open either: `--cases 300` was run twice in
this pass, once to measure and once to measure again, and the numbers are under
B. It leaves the database holding every free instrument, so the five lifecycle
tests that book one fail on it — the seed says so when it finishes.

What is left of C is **a CI pipeline** to run any of this unattended.
`docs/ci.md` is where the plan put the draft.

### D. The document store (DATA-1, DATA-2 remainder)

Documents are written to the App Service instance disk, which does not persist.
The storage service says Azure Blob and no driver exists. This is the only item
on the list that loses data rather than time, and it is blocked on a storage
account for UAT — open question 7.

Plus the write-behind challan: the bytes are still produced inside the
numbering lock.

### Smaller things, carried

- **UX-5 remainder**: measured rather than assumed, and it was stale — the
  tiles carry `aria-label` and a row's name computes from its content, which
  axe's `link-name` rule would have failed if it did not. What the measurement
  *did* find is that the name was not a sentence: the arrow between a
  journey's two ends is a glyph, so a row reached a screen reader as "New
  Delhi Chennai", and the direction word was drawn with a margin and written
  without a space, so it arrived as "atNew Delhi". Both fixed, with a browser
  test that reads the computed names.
- **Master data**: 271 customers carry double spaces, 96 the wrong
  unregistered marker, one serial is on two units, and `Customer.city` holds
  "Parel, Mumbai" where it should hold a locality and a city. The import's
  round trip reports all of it; `scripts/repair-master-text.ts` fixes some of
  it. It is a business decision, not a code one.
- **The development database** holds 2,833 orphan notices from before the test
  database existed. `npx tsx scripts/notice-hygiene.ts --apply` clears them.
- **Open questions 1-12** in `docs/journeys/decisions.md`, of which 7 (the
  storage account) and 9 (what closes a case past 180 days) block work above.

## What the walk left in the local database

The walk drove the real product against the local development database, so it
left real state behind. Recorded here because a reseed does **not** remove it —
the seed only ever adds.

- REQ-2026-00450, raised as Arjun and approved, drawing challan DEMO/237/26
- CASE-2026-0223 dispatched, delivered, installed, finished, and its return
  raised — two return papers still missing
- CASE-2026-0175: the FSR attached, which drew RET/076/26
- E-way bill 123456789012 and a docket recorded on DEMO/233/26
- Six 14-byte probe files attached as documents

None of it is wrong, and none of it is interesting. It is noted so that nobody
spends an afternoon working out who dispatched CASE-2026-0223 on a Saturday.

Since `c9e2cee` the tests no longer add to this: they have their own database
and clean up after themselves.
