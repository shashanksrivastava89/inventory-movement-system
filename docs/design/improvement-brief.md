# Design brief — the desk's day, and the requester's four taps

[← the design pack](README.md) · builds on the [information schema](information-schema.md)

For Claude Design, with the codebase. Written 25-Sep-2026 after Jorja's
review. The schema says what every stage is called, whose move it is and what
the move is; this says what to change on each screen so that a person sees
that and nothing else, and how to take a shipment from seven sittings to two.

---

## 1. The problem, and the goal

Jorja, Sales Admin, after a review of UAT: the tiles say where a box is, not
what he should do; the same booking is called five things across the screens
he opens in a morning; getting one shipment out is a run of sheets that
appear one after another; and his day is thirty bookings at thirty stops, not
one journey. The requester will not learn the system: they come back when
something reminds them, and the stages between should not depend on them.

**The goal.** Any row, on any screen, to any person: *what do I do?* answered
in two seconds, from the row. And a shipment recorded in the sittings it
actually takes — one when the carrier answers the same day, two when it does
not — with the desk typing what it knows in the order it learns it.

**What stays.** The transition table and its gates (the e-way bill before the
dispatch, the docket before the courier, the de-installation before the return
challan); the navy, the truck, the two cues (a pin for a place, a filled pill
for a state); tiles over a list, which Jorja likes as structure; Forward and
Return as the requester's only two words; the rail as a row of stamped events;
a refusal as the server's own sentence with the way out beside it; one primary
verb per page; Sample Ordering's geometry. The brief tightens what these say;
it does not replace them.

---

## 2. Principles

1. **Name the job, not the place.** A tile is something the reader does —
   *New requests*, *Shipping*, *Returns* — never where a box is. "Going out"
   is a place; "3 to get out" is a job.
2. **One state word, one ball line.** A row says which stage it is in (one
   word from the schema's table) and whose move it is (*Your move · Send the
   docket*, or *With Arjun Pike · 6 days*). Nothing else on the row is a
   state. Today a desk row carries five.
3. **Tone answers "is this mine?"** Yellow is yours. Blue is somebody else's,
   inside its allowance. Red is somebody else's past it, or a broken promise.
   Grey is nobody's. Green is settled. A place has a glyph and a pin and no
   colour.
4. **Verbs for the reader, places for the box.** The desk reads *Docket to
   send*; the requester reads *Being packed at Chennai* for the same stage.
   Both come from one table (schema §4.4), so neither can drift.
5. **Design for the day, not the shipment.** The desk's home is his morning:
   what came in, what goes out today, what is due back, what is stuck. The
   shipment's own journey is one press away on the movement, where it belongs.
6. **Record facts late; infer the earlier ones.** An installation date on the
   12th means it had arrived by the 12th. A GRN means it was collected. A slip
   with an AWB means the courier came. DIMS asks for the one fact the person
   has and fills the rest, and never refuses to record something that has
   happened.
7. **Reminders carry the answer.** A mail that says *due back on 10-Oct* has
   two buttons: *Finished — collect it* and *Need more time*. A requester who
   only ever answers reminders completes a demo.
8. **One table drives every surface.** The list row, the page header, the
   bell, the mail subject, the CSV column and the search result read the same
   stage word from the same function.

---

## 3. The screens

### 3.1 The desk's home — `/today`, "Active requests"

Five job tabs where four place-tiles were, each a tile with its count and
sentence as today, but the count is **the desk's own moves** and the sentence
is the rest:

| Tab | Count | Sentence |
|---|---|---|
| New requests | to review + waiting for a unit | *2 to review · 1 waiting for a unit · 3 with approvers* |
| Shipping | forward legs with a desk step open | *3 to get out · Blue Dart collects 2 tomorrow · 1 waiting on a token* |
| With customers | returns to book (due within 15 days, or overdue) | *31 out · 4 due back within 15 days · 2 overdue* |
| Returns | return legs with a desk step open, plus finished-and-undecided | *3 to book · 2 waiting on papers · 1 on its way home* |
| Stuck | every wait past its allowance (schema §5.1) | *6 waiting on somebody else too long · oldest 14 days* |

- **Opens on the first tab with work in it**, not on everything mixed —
  Jorja's "one tab shows only one stage", at the level of a job rather than
  of twenty-eight stages. *Everything* is the last tab, with the job as a
  column, for the person who wants the mixed list.
- **The sub-status select** under a pressed tab lists the schema's stages in
  that job with counts — *Pickup to book (2) · E-way bill to record (1) ·
  Docket to send (3)* — as it does today, from one list.
- **Order**: the desk's own moves first, by urgency (nearest promise, longest
  wait), then the rest by how long the ball has sat with whoever has it.
- **The day strip**, above the tabs, one line: *Today: Blue Dart collects 3 ·
  2 dockets to send for tomorrow's pickups · 4 returns due within 15 days.*
  It is the desk's morning in a sentence, and each clause is a link into the
  tab already filtered.
- **Stuck** is the Chase board taken in: the row's verb is *Chase*, the mail
  composes as it does on the case page today, and the last chase is on the
  row. The board's address stays and opens this tab.

**The row** (one component, used by every list, header and notice):

```
[place glyph]  GEL DOCUMENTATION UNIT E395 · 785BR12345                          Docket to send
               AIIMS Jodhpur · Arjun Pike · REQ-2026-00042    Your move · Send the docket
                                                                  Blue Dart collects 27-Sep
```

- Line 1: what it is; the stage word, right, as the filled state pill.
- Line 2: customer · city (the pin) · requester · reference, muted; the ball
  line, right, in the ball's tone.
- Line 3, only where a date binds: the promise or the pickup.
- On a phone the stage leads line 2 in words and the reference is last and
  small, as the row already does at 480 px.
- The place glyph is the lead token as today; the place *word* leaves the row.

### 3.2 The shipment worksheet — `/moves/:legId`

The movement page keeps its shape — what it is, the route, the papers — and
its **Next** card becomes a worksheet: the five desk steps as five lines on
one card, done in any order, each line holding its fact and its state.

```
Ship it                                                  DEMO/031/26 · print
─────────────────────────────────────────────────────────────────────────────
Pickup request   3 boxes · 42 kg · air · Murugan, 98xxx   ✓ sent 24-Sep · send again
Booking          Blue Dart · token [__________]            ○ waiting on Blue Dart · 2 days
E-way bill       [12 digits]  [attach the bill]            ○ to record — over ₹50,000
Docket           to Murugan · 3 papers · compose          ○ after the e-way bill
Dispatch         collected on [date] · AWB [________]      ○ after the docket
```

- **Each line**: the label, the fields it needs (typed in place, saved as a
  draft on the movement so nothing is lost to a stray click), a state — done
  with its date, to do, not needed, waiting on the carrier with the days —
  and its act (compose and copy the mail; attach; record).
- **The gates read as the state of a line** ("after the e-way bill"), not as
  a refusal on a button that appears later. The order stays the API's order;
  the typing does not have to.
- **The docket line composes from the lines above** — the booking, the bill,
  the papers ticked — and *Send* is on the line. *Sent outside DIMS on ‹date›*
  is offered beside it, for the docket that went from Outlook (a decision,
  schema §9.2).
- **Dispatch** is one date and the AWB; the date prefills from the booking's
  pickup date, because the slip with the AWB is what the courier leaves
  behind.
- **"It has already gone."** A quiet link under the card opens the same five
  lines as one form for a shipment done outside DIMS; what was skipped is
  recorded on the movement as a flag, not refused (schema §7, last row; a
  decision).
- The header carries the stage word, the ball line and the promise, as the
  row does. The challan number stays as the page's title: it is the thing the
  desk came for.
- The papers card, the requester's papers, the *For Arjun* pills (the holder's
  acts taken for them) and *The whole case* stay where they are.

**Bring it back** is the same worksheet on a return leg, with two lines above
the five — *Papers: waiting on the field service report · from Case Log India
· 6 days · chase / attach* and *De-installation: engineer booked ‹date› /
record it* — and the **GRN** as the last line, which asks *collected on
‹date›* when nobody recorded the dispatch. The return challan draws itself
when the lines above it are done, as today, and the page says so on the line.

### 3.3 Cases — the record

`/cases` stops being a second dashboard. It opens on the table: search by
challan, serial, requestor or customer; columns for the case, the instrument,
the customer, the **stage word**, the **ball line**, the two clocks; the five
jobs as a filter, not as tiles; the export as today. The case page keeps its
journey, *Now* and *The record*; its header carries the stage word, the ball
line and the promise, and its *Now* card is the one verb, with the *For ‹who›*
pills under it.

### 3.4 The requester's home — `/requests`

A to-do list, not a dashboard.

```
Arjun, your requests.

Your move
  Confirm the qCycler 96 arrived at AIIMS Jodhpur              3 days ago
  Finish the demo at Harbor Chennai — due back 10-Oct            12 days
  Send the customer feedback form for the GelImager at TMC        6 days

Nothing to do
  with Sales Admin (3) · with Feargal Butala (1) · on its way (1) · on demo (2) · coming home (1)

2 half-written · clear the old ones
```

- **Your move** first: one line per booking, the verb first, the customer,
  the wait or the promise. Yellow. Empty says *Nothing needs you.*
- **Nothing to do** grouped by the ball, each group a press to open. Blue.
- Half-written is a line, never a tile; the bulk delete stays.
- The tiles go. New request stays top right. All requests stays as the record
  with the same words.

### 3.5 The requester's booking — `/requests/:id`

- **Header**: their stage word and the ball line — *Your move · Confirm it
  arrived* or *With Sales Admin · 2 days* — with the promise clock where one
  runs. The state sentence (`stateSentence`) becomes this line.
- **Where is it now?** — one catch-up sheet for the arrival and the
  installation: *arrived on ‹date›*; where the product installs, *installed on
  ‹date›* (optional) and the work order (optional); the case log number
  (optional, four purposes). An installation date alone sets the arrival to
  the same day. It replaces two sheets and can be filled a fortnight late.
- **Finished — where next?** stays as the one act it is. **Need more time**
  sits beside it once the promise is within 15 days.
- **Hand it over** is one tap, prefilled with the carrier's pickup date.
- The two rails stay, Forward and Return, and their rings say the ball line.

### 3.6 Reminders with the answer in them

One mail, one design, for every reminder in the schema's §8 table:

```
Subject:  Due back 10-Oct · qCycler 96 at Harbor Chennai
          Your move · Finish the demo, or ask for more time

          The demo allowance ends on 10-Oct-2026 (12 days). Sales Admin books
          the collection for that day unless you say otherwise.

          [ Finished — collect it ]   [ Need more time ]
```

- The subject is the stage word; the first line is the ball line; the two
  buttons are the requester's verbs. The links are signed and single-use, the
  way the approval mail's are, and open the same sheet in the app when more is
  needed (a date, a reason).
- The **15-day rule**: the reminder goes to the requester *and* the desk, and
  the row enters the desk's Returns tab as *Book the return* the same hour.
  Then at 7 days, on the day, and weekly after, the manager copied at 14 days
  over.
- The same shape for *Has it arrived?*, *Is it installed?*, *Blue Dart
  collects tomorrow — hand it over*, and, to the desk, *no GRN after 7 days*.
- Teams carries the same card when the webhook exists; nothing is designed
  for Teams alone.

### 3.7 The AI seam

Shashank asked about "the hidden AI component". DIMS has never had one; the
thing remembered is **Sample Ordering's AI seam** — a `ModelProvider` port
(`server/providers/model-provider.js`) that ships off, and off means
invisible: no panel, no inline-assist buttons, no disabled controls hinting at
a feature that does not work. It appears only when the regional flag is on
*and* an Azure AI Foundry endpoint is configured, and every request records
its `entry_path` — typed by hand, inline assist, assistant — so the review
card can badge a suggestion and the reports can measure adoption against a
manual baseline. The AFE Workbench drew the same line more sharply
(`docs/architecture.md` §16): AI only where the work is genuinely
probabilistic and never as a decision; flags off by default and lockable per
environment; a proposal inert until a person taps *Use these*; a weak read
not offered; every proposal showing what it read; an override a flag with a
justification; provenance travelling with the value — *read by · confidence
· confirmed by whom*.

DIMS should take the seam as the siblings have it, and point it at the
touchpoint problem. There is no chat window and no assistant with a voice. The
model sits behind the places where facts already arrive — a reply to a
reminder, the carrier's mail, a paper somebody uploads — turns them into the
fields a screen would have asked for, and a person confirms with one tap. It
never records a fact on its own; the confirmation replaces the typing, and a
reply to a mail is a sitting people already make.

- **A reply is a record.** Every reminder can be answered by replying to it.
  *"Yes, it came on Monday and the engineer installed it on Wednesday"*
  becomes *Arrived 22-Sep · Installed 24-Sep* on the booking, the reply quoted
  beside it, and one button: **Record both**. On the desk's row the same:
  *Arjun replied 09:41 · arrived 22-Sep, installed 24-Sep · Record*.
- **The carrier's answer fills the line.** Blue Dart's mail with the token
  and the pickup date lands on the worksheet's Booking line as a proposal:
  *from Blue Dart's reply, 09:41 — token BD-1234567, collects 27-Sep ·
  Use it*. A photo of the slip fills the AWB.
- **A paper reads itself.** The e-way bill PDF gives its number and whether
  Part B is present; the field service report gives the de-installation date;
  the GRN slip gives the reference. The field is prefilled, the source is
  shown, the person confirms.
- **Words into the catch-up sheet.** On the requester's booking and on the
  desk's *It has already gone*: a box that takes a sentence — *collected
  Friday, AWB 5566, docket sent from Outlook* — and fills the lines, which the
  person reviews before recording.

The rules, which are the siblings' rules:

1. **Off, and invisible when off.** One flag on Settings (IT's), off by
   default, forbidden per environment the way the Workbench's
   `FEATURES_LOCKED` does it, and on only when the flag is on *and* a Foundry
   deployment is configured. No screen advertises the seam while it is off.
2. **Proposes, never records.** A proposal is inert until *Use it*. Below a
   confidence floor the field stays empty and says why; nothing is worse for
   the seam being there.
3. **Shows its source.** The sentence or the paper it read sits beside the
   proposal, the box ringed where a paper was read, so a person confirms
   against the document rather than against a number.
4. **Provenance travels.** The movement records *read from Arjun's reply of
   22-Sep · confirmed by Jorja*, or *typed by Jorja*, the way Sample Ordering
   records `entry_path`; the history tab and the audit show it, and an
   override against a proposal carries a reason.
5. **One validation path.** What the seam proposes is recorded through the
   same service methods the sheet calls, so a gate refuses it the same way,
   and there is nothing new to learn: it attaches to reminders, replies,
   uploads and the worksheet. There is no AI screen and no persona.

Draw the **proposal state** as a component: a prefilled field with its source
line under it and *Use it* / *Not this*, so every screen works with the seam
on and off. What it depends on, so the design does not assume it is free:
inbound mail through Graph (the directory's credentials, from the environment
at deploy); an Azure AI Foundry deployment in the tenant, its endpoint and
deployment names from the environment and never from the repository; tracing
to Application Insights, never a third-party service; and the security
review's yes on booking facts — customer names, dates, a token — going to it
(schema §9). Until then the seam stays off and the typed field is what runs.

### 3.8 Everywhere else the words appear

The bell, the search results, the CSV exports, the Docket history, Where
things are and Bottlenecks read the stage word and the ball line from the
same function. The CSV keeps a *Leg status* column with the enum for Finance
and gains *Stage* and *Whose move* in the schema's words. The approver's
screens are unchanged.

---

## 4. The kit — components to design

New, or changed enough to draw again:

- **StageWord** — the filled state pill with the schema's word; the desk's or
  the requester's column by viewer. It replaces the place word in `Status`.
- **BallLine** — *Your move · ‹verb›* in yellow; *With ‹who› · ‹n› days* in
  blue; red past the allowance with *chase*; grey for nobody. One component
  for the row, the header and the mail's first line.
- **JobTile** — the tile with a count that is the reader's own moves and a
  sentence that is the rest; pressed, it is a tab.
- **DayStrip** — one sentence of clauses, each a link into a filtered tab.
- **WorksheetLine** — label, inline fields, state, act; and the card of five.
- **CatchUpSheet** — two dates and two optional numbers, one sheet.
- **OneTapMail** — the reminder with two signed buttons.
- **Proposal** — a field prefilled by the AI seam, its source under it,
  *Use it* / *Not this*; the same field empty when there is nothing to propose.

Kept as they are: `Row`, `Grid`, `Buckets`, `NextStep`, `Rail`, `Trip`,
`TwoClocks`, the sheets, `Where` and `Status` in `ui/Cues.tsx` (the pin and
the pill), `.state` filled and `.tag` unfilled.

---

## 5. What to deliver

At 1440 and at 375, light and dark:

1. The desk's home with each tab pressed, the day strip, and *Everything*.
2. The worksheet at three moments: nothing done; the token awaited; ready to
   dispatch. And once as *It has already gone.*
3. The return worksheet waiting on the field service report.
4. The case page header and *Now* on a case at stage D3.
5. The requester's home with three moves and two half-written.
6. The requester's booking at C2 (arrival to confirm) and at D3 (due back),
   with the catch-up sheet open.
7. The 15-day mail, and the *Has it arrived?* mail.
8. Cases as the record.

And a **copy deck**: every stage word in both columns, every ball line, every
verb, every tile sentence and every mail subject — taken from the schema, with
no new words. A screen annotated with the schema key each row is showing (A4,
B3, E3 …) is worth more than a screen that is merely beautiful.

---

## 6. Acceptance — the Jorja test

1. Show Jorja any row on any screen and ask *what do I do?* He answers in two
   seconds, from the row, without opening it.
2. No row carries two state words. No tile is named for a place.
3. One booking reads with the same stage word on the desk's list, Cases, the
   case page, the movement page, the bell, the CSV and a search result — and
   with its requester word on the requester's side.
4. Sittings: a forward leg at the desk in at most three (review, ship-it once
   or twice); a demo for the requester in at most four taps; a return at the
   desk in at most three.
5. A requester who does nothing but answer reminders completes a demo.
6. Nothing looks pressable that does nothing; every refusal is a sentence
   with the way out beside it.

---

## 7. Constraints from the code, for the design to respect

- **Where the words live today.** `Dims.Web/src/domain/place.ts` (the eight
  places), `today.ts` (the desk's tiles and `STAGES`), `requestor.ts` (the
  requester's tiles and `REQUESTOR_STAGES`), `cases.ts` (the case tiles),
  `chase.ts` (the chase piles), `oneThing.ts` (the chip), `journey/status.ts`
  (phases), `journey/stations.ts` (the rail's stops); on the API,
  `domain/stages.ts` (the ladder), `domain/attention.ts` (the chase flags),
  `domain/notifications.ts` (the titles). The schema's table replaces the
  first seven with one module, held to the API's copy by a test the way
  `domain/unit-label.ts` is.
- **The guards.** `src/guards/copy.test.ts`: no string over ninety
  characters, no toast that predicts the next step, no screen naming more
  than two status literals, no hand-rolled style objects (a ratchet), no
  sheet asking OK or Cancel. `styles.test.ts` keeps the chrome's classes and
  the page's apart. Every colour is a token; the dark theme redefines tokens
  and nothing else.
- **The gates stay.** Dispatch waits on the e-way bill (with Part B) and the
  docket; the return challan waits on the de-installation and the papers; the
  GRN wants the waybill slip and the e-way bill on file; a request needs its
  papers to be sent. The worksheet draws them as line states.
- **A requester never sees** a challan number, a case reference, a leg
  status or a desk step. Their words are the schema's requester column.
- **The one-tap links** follow the approval mail's pattern: a signed,
  single-use token in the envelope, bound to the person it went to, a 410
  once used.
- **What needs API work**, so the design does not assume it is free:
  `RECORD_INSTALLATION` legal from DISPATCHED, writing the arrival; the GRN
  taking a collection date; a 15-day reminder from the promise, with Sales
  Admin in its audience; draft facts saved on a movement for the worksheet;
  tokens for the holder's one-tap answers; a flag for facts recorded after
  the event; and the stage table itself, shared by both sides.
