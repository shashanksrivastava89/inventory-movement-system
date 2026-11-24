# Browser tests

Every defect in the visual pass — a paper that opened behind the sheet that
opened it, a page that would not scroll again, an input drawn outside its card,
a breadcrumb that walked past its own validation, a queue that rendered every
title as one letter on a phone — was found by a person looking at a screen.
None of them could fail a unit test. This is the answer to that.

## Running it

The suite drives a **built** DIMS against `dims_test`, on a port of its own, and
starts that server itself.

```bash
docker compose up -d db-test          # the test database, in tmpfs
npm run db:test:reset                 # migrations and reference data
npm --prefix src/Dims.Api run seed:scenarios:test -- --stable
npm run build                         # the SPA, into public/
npm --prefix src/Dims.Api run build   # the API, into dist/
npm run e2e                           # from the repository root
```

First time only:

```bash
npm run e2e:install
```

The last three are the loop; the first three are once per Docker restart,
because the test database lives in tmpfs and goes when the container does.
`npm --prefix src/Dims.Api test` walks the scenarios in by itself when there are
none, so running the API suite is also a way to get here.

Nothing above touches the database a developer has been clicking around in:
`scripts/guard-test-db.mjs` is what points the server at `dims_test`, the same
gate the API suite goes through, and it puts the documents in `.storage-test`
beside it. Point `DIMS_BASE_URL` somewhere else to run the same specs against a
deployed environment.

## The cases it opens

`e2e/scenarios.json` and `docs/scenarios.md` are written by the seed: one case
resting at every stage of a booking, plus the three endings that are not on the
main line and a review with rates to type. A spec asks for a stage —

```ts
const WAITING = at('reviewed')        // the one on an approver's desk
const RATES = scenario('S19')         // the one whose master has no rate
```

— and gets a reference that means the same thing on every machine. When the
database does not hold it, `seeded(page, row)` **fails** with the command to
run. It does not skip.

## What is in here

| Spec | What it holds down |
|---|---|
| `cues.spec.ts` | Every row leads with the kind of place it is at, in one grey, and names the place in words; a state is a rectangle with a glyph; a unit being packed on Inventory is going where its booking is going, never to its own shelf; the trip box's two ends sit on one line with the rule between them, in two colours |
| `wizard.spec.ts` | What is asked before Where; the breadcrumb cannot walk past Continue, and neither can a typed address; people are a list you can see past; no step reads a later step's answer |
| `interruptions.spec.ts` | The paper opens in front of the sheet and gives the scroll back; the review panel stays under the cursor; the rate boxes stay inside the card |
| `approver-mobile.spec.ts` | At 375: the queue is readable, says where it is going, and the decision fits |
| `typing.spec.ts` | A field cannot hold a wrong character: no eleventh digit, no letter in a number, no rate past the top slab, and a paste goes through the same rule a keystroke does |
| `a11y.spec.ts` | axe, serious and critical only, on the four screens the product is used on |
| `budgets.spec.ts` | What a screen costs to open: a handful of calls, nothing asked twice, and nothing at all while the tab is hidden |
| `refusals.spec.ts` | A wall is said out loud, in the server's own words or as the state of a worksheet line, beside the step that clears it — and the walls behind the first one are named too |
| `finishing.spec.ts` | Ending a demo is one sheet: the day it finished, the engineer's day in a field of its own, home or onward; it will not close on a missing day, and no two buttons in it read the same |
| `deep-links.spec.ts` | Every route in `ROUTES`, opened cold as somebody allowed there: it renders, it is titled, and it does not throw |
| `bell.spec.ts` | The notices panel leads with what needs somebody, its titles have a contrast ratio a person can read, and Escape gives the bell its focus back |
| `landing.spec.ts` | The desk's journey tabs, one always open, and its old links; a requester's six tiles over a card per booking; Cases' Open/Closed switch and whole-row links; the filters live in the address; a return booked and papered needs its holder, whose card opens the dispatch in one tap |
| `mail.spec.ts` | Every sheet that composes a mail offers the copies for Outlook; the docket takes any address, says who is outside Acme, and refuses what is not one |
| `caselog.spec.ts` | The installation call is offered once the instrument is on its way and never on the way home; the arrival asks for its number; the desk's button opens the same composed mail |
| `rollback.spec.ts` | An earlier stop under the worksheet's Every stop offers the desk "Roll back here" and lists what goes before anything goes; a stop it cannot go back to says why in words; the requester's stops have nothing to press |

## Two rules, learned the hard way

**Counting is not waiting.** `locator.count()` answers with whatever is on the
page at that instant, so a screen that fetches and then renders gives a flaky
zero. Every assertion waits on something first — `expect(x).toBeVisible()`
before `.count()`, always.

**A skip is not a pass.** Five specs used to describe the database they found
rather than the situation they meant to test: two took "the first SUBMITTED
request" and skipped when it happened to have nothing to type, three skipped
when the approver's queue was empty, which on an unwalked database was every
run. They name a scenario now. A suite that quietly skips its best assertions
is worse than one that fails, because nobody reads a green run, and there are
no skips left in it.

**Fonts move the layout after first paint.** Every assertion about geometry
waits on `settled(page)` first. Without it a run says the itinerary's two ends
are eleven pixels apart and the next says nought, which looks exactly like the
bug it is there to catch.

`deep-links.spec.ts` reads `ROUTES` from the SPA itself rather than a copy, so
a route added without a thought for cold loading fails on the day it is added,
and one that has no seeded case to point its parameter at fails too rather than
being skipped over.

## Not here yet

Per `docs/journeys/findings.md` initiative C: the volume database
(`--cases 300`) that the performance budgets want measuring against, and a CI
pipeline to run any of this unattended.

`npm run simulate` in the API package is the same idea aimed at the API rather
than the screens: one instrument the whole way round, through the calls the
screens make.
