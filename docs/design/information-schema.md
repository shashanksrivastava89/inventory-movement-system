# DIMS information schema — one journey, one vocabulary, whose move it is

[← the design pack](README.md)

Written 25-Sep-2026 from Jorja's review with Shashank and the business's
workflow sheet ("Demo Workflow Chart & Journey"). It says, once, what the
product should call each stage of a booking, who holds it there, what the next
move is and by when — so that every screen, mail and file reads the same. The
[improvement brief](improvement-brief.md) applies it screen by screen.

Nothing here changes what DIMS records or the gates it keeps (the transition
table in `Dims.Api/src/domain/leg-state-machine.ts` stays as it is, except
where §7 says a fact could be accepted late). It changes what a person is
shown, and in which words.

---

## 1. What Jorja said, and what it means

> "The words should be actionable rather than directional." On Cases: "Going
> out — so what? What should I do?" "Out on demo — is it with the requester,
> or installed at the customer? Is there an action for me?" "Coming back —
> seems I don't have to do anything." "So many statuses, reworded everywhere
> and packaged into one." "One stage demands so many actions: challan, pickup
> booking, e-way bill, AWB, papers, send email." "I handle many cases,
> requests and legs at once, at different stages, and there is no cue for what
> to do next. The shipment's journey is on the screen, but that is not my
> journey across the day."

Three faults, and they are different faults:

1. **The words are about the box, not the reader.** "Going out", "Out on
   demo", "Coming back" say where the instrument is. Jorja's question is
   *whose move is it, and is it mine*. A tile named for a place cannot answer
   that, so every tile has to be opened to find out.
2. **One moment has many names.** The same booking, at the same instant, is
   called different things on the desk's list, the case list, the chase board,
   the requester's list, the case page, the rail and the mail (§6 has one
   moment with seven names). The words are each defensible; together they read
   as a system that does not know what it thinks.
3. **A stage is many acts.** Getting one box out of Chennai is seven separate
   sheets — pickup request, booking, e-way bill, docket, dispatch, waybill
   slip, and the mail in between — each opened from a button that appears only
   once the one before it is done. The desk cannot type what it knows in the
   order it learns it.

And two facts about the people that the shape of the product has to follow:

- **Sales Admin works a queue, not a shipment.** Thirty bookings at thirty
  different stops. His three questions, in his words: *which cases are pending
  with customers, for how long, and which returns do I have to book — with the
  system reminding them 15 days before, not me; which new requests do I have
  to process; where else am I needed to unblock the supply chain.* His home
  screen should be those three questions.
- **The requester is low-touch and will not learn the system.** They will
  take the box to the customer, get it demonstrated, and touch DIMS again when
  something reminds them to. So DIMS should ask them for as little as it can,
  accept facts late, infer what it can from what it is told, and put the answer
  in the reminder itself.

The challan is the tie. Approval draws the delivery challan and only DIMS
draws it; the return challan the same; the GRN stops the 180-day clock and
Finance wants it. Those three anchors bring people back. Everything between
them should be recordable whenever they do come back, in any order.

---

## 2. The mental model: four questions a row answers

Every row, header and notification about a booking answers exactly these, in
this order, one word or line each:

| | Question | The answer is | Example |
|---|---|---|---|
| 1 | **Where is it?** | one of eight places (§4.1) | *With the customer* |
| 2 | **Whose move is it?** | one holder of the ball (§4.2) | *Yours* — or *With Arjun Pike · 6 days* |
| 3 | **What is the move?** | one verb, shown only when it is the reader's (§4.3) | *Book the return* |
| 4 | **By when?** | the promise or the wait | *back by 10-Oct-2026 · 12 days* |

Rules that follow:

- **One state word per row.** Today a desk row carries a place token, a place
  word, a stage, a next-act chip and the tile it sits under — five readings of
  one state. It carries one stage word and one ball line.
- **Tone answers question 2, not question 1.** Yellow is *yours*. Blue is
  *somebody else's, inside its allowance*. Red is *somebody else's and past
  it*, or a promise broken. Grey is *nobody's*. Green is *settled*. A place is
  never coloured; it is a glyph and a pin.
- **Verbs for the reader, places for the box.** A requester never reads
  "Docket to send"; the desk never reads "being packed at Chennai" as a
  status. The stage table (§4.4) gives both words for every stage, so they
  cannot drift.
- **A word means the same thing everywhere.** The stage word on the list is
  the stage word in the case page header, the movement page header, the
  notification title, the CSV export, the search result and the tile's
  sub-status select.

---

## 3. The journey as the business drew it

The sheet's Journey tab, mapped to what DIMS records and to the stage in §4.4.
The sheet has seventeen steps; DIMS has twenty-three leg statuses and eleven
request statuses under them, which nobody outside the code should ever read.

| # | Owner (sheet) | Step (sheet) | Leg | What DIMS records | Stage |
|---|---|---|---|---|---|
| 1 | Requester | Request submitted for approval | Forward | `submittedAt`; SUBMITTED, or IN_REVIEW where the matrix names a reviewer | A2, A4 |
| 2 | Approver | Request approved | Forward | APPROVED → the challan is drawn in the same act (`challanDate`) | A6 → B1 |
| 3 | Sales Admin | Review and sent to Bluedart for pickup | Forward | the pickup request drawn and mailed (`pickupFormDrawn`) | B1 → B2 |
| 4 | Sales Admin | Token received, share DC & e-way bill | Forward | `carrierToken` (PICKUP_BOOKED); e-way number + Part B; `docketSentAt` | B2 → B3 → B4 |
| 5 | Sales Admin | Record the dispatch, date & docket slip | Forward | `dispatchedAt` (DISPATCHED); `awbNumber`; waybill slip attached | B5 → C1 |
| 6 | Requester | Log the case for installation (A, C, G, H) | Forward | `caseLogRequestedAt`, `serviceCaseNumber` | alongside C1–D1 |
| 7 | Requester | Confirm on receiving the material | Forward | `deliveredAt` (DELIVERED); plug-and-play starts the demo clock here | C2 → D1 or D2 |
| 8 | Requester | Record the installation (if applicable) | Forward | `installedAt` (INSTALLED); `legDueDate` and `returnByDate` written | D1 → D2 |
| 9 | Requester | Demo completed | — | `releasedAt` (RELEASED), with "where next" as a note | D2 → E1 |
| 10 | Requester | Record the de-installation case log | Return | `deInstallCallLoggedAt` | E4 |
| 11 | Requester | De-installation completed | Return | `deInstalledAt` | E4 |
| 12 | Requester | Released for return pickup | Return | the same act as 9 in DIMS ("Finished — where next?") | E1 |
| 13 | Sales Admin | Check and book the return pickup | Return | REQUEST_RETURN → a return leg (RET series); the challan draws when the papers are in | E1 → E5 |
| 14 | Sales Admin | Review and sent to Bluedart for pickup | Return | the pickup request on the return leg | B1 → B2 |
| 15 | Sales Admin | Token received, share DC & e-way bill | Return | token; e-way where over the threshold; docket | B2 → B4 |
| 16 | Requester / SA | Record the dispatch | Return | `dispatchedAt` (RETURN_IN_TRANSIT) — the holder's to record | B5 → C3 |
| 17 | Sales Admin | Material received in WH, record the GRN | Return | `grnRecordedAt` (GRN_RECORDED); the case closes itself when the papers are in | C3 → F1 → F2 |

Three things the sheet says that the product should take from it:

- Steps 3–5 and 14–16 are **one job** — get a box on the road — done in one
  sitting where the carrier answers quickly and two where it does not. DIMS
  draws them as five gated sheets.
- Step 13 is the desk's, and it is **triggered by the return date as much as
  by the holder**: "check and book the return pickup" is what Jorja does when
  a case is due back, whether or not the requester has said so. DIMS today
  waits for the holder's "finished".
- Steps 7 and 8 are two events in the world, and one visit for the requester.

---

## 4. The vocabulary

### 4.1 Where it is — eight places

Unchanged from `domain/place.ts`. Used as the group a stage belongs to, the
glyph on the row's lead, and the pin phrase ("at Jodhpur", "on its way to
Chennai"). **Never used as the state a person reads to decide what to do.**

| Place | Word | Covers |
|---|---|---|
| shelf | On the shelf | a booking with no movement yet; refused or withdrawn |
| packing | Being packed | approved, papers drawn, not gone — out of Chennai or home from a customer |
| outbound | On its way | with the carrier, heading out |
| there | With the customer | delivered, installed, on demo, due, overdue |
| free | Free to move | demo finished; nothing has moved |
| inbound | Coming back | with the carrier, heading home |
| home | Back home | received at Chennai |
| out | Out of action | cancelled, written off, blocked |

### 4.2 Whose move it is — the ball

Exactly one at a time. The row names it, and it is the one thing the tone
says.

| Holder | Reads as | Notes |
|---|---|---|
| the reader | **Your move** | yellow; the verb is printed |
| the requester / holder | With Arjun Pike · 6 days | who, and how long they have had it |
| Sales Admin | With Sales Admin · 2 days | the requester's view of the desk's steps |
| the approver | With Feargal Butala · 3 days | reviewer or manager, by name |
| the carrier | With Blue Dart · collects 27-Sep | token awaited, or in transit |
| the engineer | With Case Log India · 5 days | installation or de-installation booked |
| Chennai | With Chennai · to check in | the warehouse, for the GRN |
| nobody | — | on demo inside its window; finished |

"How long" is days since the ball arrived there. Past its allowance (§5, the
Stuck pile) the line goes red and says so: *With Arjun Pike · 11 days · chase*.

### 4.3 What the move is — the verbs

A closed list per holder. A verb is printed only on the reader's own rows.
Everything else about a row is a fact, not an instruction.

**Sales Admin** — Review it · Offer a unit · Send the pickup request · Record
the booking · Record the e-way bill · Send the docket · Record the dispatch ·
Book the return · Attach the report · Book the engineer · Record the GRN ·
Decide where it goes · Chase ‹who› · Close the case.

**Requester** — Finish and send it · Change it and send it again · Confirm it
arrived · Record the installation · Finish the demo · Ask for more time · Send
the ‹paper› · Record the de-installation · Hand it to the carrier.

**Approver** — Cross-check · Approve · Decline · Send back · Grant more time
· Refuse more time.

Drawing the challan, drawing the return challan and closing a case whose papers
are in are DIMS's own acts and are never offered as verbs.

### 4.4 The stages — the one table

Every booking is in exactly one stage. The key is the code's; the two words are
what the desk and the requester read; the ball and the moves follow §4.2–4.3.
Grouped by place, in the order a booking meets them. A return leg walks the
**B** stages again after **E5**, with the return's words.

| Key | Desk reads | Requester reads | Ball | Desk move | Requester move |
|---|---|---|---|---|---|
| **A · On the shelf — the booking** | | | | | |
| A1 | Half-written | Half-written · ‹age› | requester | — | Finish and send it |
| A2 | With ‹reviewer› to cross-check | With ‹reviewer› to cross-check | reviewer | chase after 2 days | — |
| A3 | Sent back to ‹requester› | Sent back to you · "‹reason›" | requester | — | Change it and send it again |
| A4 | To review | With Sales Admin to check | Sales Admin | Review it | — |
| A5 | Waiting for a unit | Waiting for a free unit | Sales Admin | Offer a unit | — |
| A6 | With ‹approver› to approve | With ‹approver› to approve | approver | chase after 2 days | — |
| A7 | Declined · "‹reason›" | Declined · "‹reason›" | nobody | — | Clone request |
| A8 | Withdrawn | Withdrawn | nobody | — | — |
| **B · Being packed — the shipping (forward, and again for the return)** | | | | | |
| B1 | Pickup to book | Being packed at Chennai *(return: Pickup being arranged)* | Sales Admin | Send the pickup request | — |
| B2 | Pickup asked · with ‹carrier› for a token | same | carrier | Record the booking | — |
| B3 | E-way bill to record | same | Sales Admin | Record the e-way bill | — |
| B4 | Docket to send | same | Sales Admin | Send the docket | — |
| B5 | Ready · ‹carrier› collects ‹date› | *(forward)* same · *(return)* **Hand it to the carrier** | Sales Admin at Chennai; the holder at a customer | Record the dispatch | Hand it over, record the dispatch |
| **C · On its way / Coming back** | | | | | |
| C1 | On its way to ‹city› · due ~‹date› | On its way to you · due ~‹date› | carrier | — | — |
| C2 | Arrival to confirm · ‹n› days | Has it arrived? | requester | Ask if it arrived | Confirm it arrived |
| C3 | On its way home · ‹carrier› | On its way back | carrier | Record the GRN when it lands | — |
| **D · With the customer** | | | | | |
| D1 | Installation to record | Record the installation | requester (with the engineer) | Record it for them | Record the installation |
| D2 | On demo · day ‹n› of ‹m› | On demo · back by ‹date› | nobody | — | Finish the demo |
| D3 | Due back ‹date› · ‹n› days | Due back ‹date› · ‹n› days | Sales Admin **and** the requester | Book the return | Finish the demo · Ask for more time |
| D4 | Overdue · ‹n› days past ‹date› | Overdue · ‹n› days past ‹date› | the requester (Sales Admin chases and may book) | Book the return · Chase | Finish the demo · Ask for more time |
| D5 | More time asked · with ‹approver› | More time asked · with ‹approver› | approver | — | — |
| **E · Free to move — finished** | | | | | |
| E1 | Finished · decide where it goes | Finished · Sales Admin decides | Sales Admin | Book the return · Send it on | — |
| E2 | Going on to ‹city› · with ‹approver› | Going on to another customer | approver | — | — |
| E3 | Waiting on ‹paper› · from ‹who› | Send the ‹paper› | requester or engineer | Chase the papers · Attach the report | Send the ‹paper› |
| E4 | Engineer to take it out | Record the de-installation | engineer (the requester records) | Book the engineer | Record the de-installation |
| E5 | Return challan drawn · pickup to book | Pickup being arranged | Sales Admin | → B1 on the return leg | — |
| **F · Back home / Out of action** | | | | | |
| F1 | Received · case to close | Back at Chennai | Sales Admin | Close the case | — |
| F2 | Back and closed | Back at Chennai | nobody | — | — |
| F3 | Sold to the customer | Sold to the customer | nobody | — | — |
| F4 | Written off | Written off | nobody | — | — |
| F5 | Cancelled · "‹reason›" | Cancelled | nobody | — | — |

Where a stage is derived from, and the words it replaces:

| Key | Derived from | Replaces (today's words for the same moment) |
|---|---|---|
| A1 | request DRAFT | Half-written · Not sent · "Finish and send it" |
| A2 | IN_REVIEW | With the FAS reviewer · "checking" · Cross-check |
| A3 | RETURNED | Sent back to be changed · Sent back to you · "sent back · change it" |
| A4 | SUBMITTED | Waiting on a review · With Sales Admin · To check · "Review it · 3 days" |
| A5 | AWAITING_STOCK | Waiting for a free unit · Waiting for a unit |
| A6 | VALIDATED, PENDING_APPROVAL | Checked, not yet sent on · With the approver · "with Feargal Butala · 3 days" |
| A7, A8 | REJECTED, WITHDRAWN | Declined · Not going ahead · Withdrawn |
| B1 | APPROVED, CHALLAN_GENERATED, no token, no form | Being packed · Approved · To ship · Pickup request to send · Being packed at Chennai |
| B2 | CHALLAN_GENERATED, form drawn, no token | Booking to record *(today folded into B1)* |
| B3 | PICKUP_BOOKED, e-way required, number or Part B missing | E-way bill to record |
| B4 | PICKUP_BOOKED, docket not sent | Docket to send |
| B5 | PICKUP_BOOKED, docket sent | Ready to dispatch · With the holder to hand over · To hand to the carrier · "with Arjun · to hand over" |
| C1 | DISPATCHED, before the carrier's expected transit | On its way · On the road · "travelling" · Going out |
| C2 | DISPATCHED, past it | To confirm it arrived · "Dispatched 5 days ago, arrival unconfirmed" · Silent |
| C3 | RETURN_IN_TRANSIT | Coming back · On its way back · "returning" |
| D1 | DELIVERED, the product installs, no `installedAt` | Arrived, not yet installed · To record the installation · Delivered |
| D2 | INSTALLED, IN_USE, or DELIVERED plug-and-play, inside the promise | With the customer · Out on demo · On demo · In use · "with you · day 12 of 90" |
| D3 | promise (§8) within 15 days, or DUE_SOON | Near the end of the demo window · "Due back in 6 days" · Running late · Due back |
| D4 | promise passed, or OVERDUE | Past the demo window · "9 days past the return date" · Running late · Due back |
| D5 | an extension asked and undecided | More time |
| E1 | RELEASED, no return, no onward booking | Free to move · Decide where it goes next · Finished, with Sales Admin · Coming back |
| E2 | RELEASED, onward booking open | "Going on to Patna · with Kalpit Keary" · Sent on to another customer |
| E3 | RETURN_REQUESTED (or RELEASED) with return papers missing | Waiting on return papers · Papers to send · "Waiting on the field service report" · Stuck · Coming back |
| E4 | installed, not de-installed, demo over | De-installation to record · To record the de-installation · "Book the engineer to take it out" |
| E5 | return leg CHALLAN_GENERATED | Return challan to draw · Coming back · Pickup being arranged |
| F1 | GRN_RECORDED, case open | Case to close · Back home · "Received 3 days ago, case still open" |
| F2–F5 | CLOSED · CONVERTED_TO_SALE · written off · CANCELLED | Back and closed · Done · Sold · Out of action |

**Why the count does not matter.** This is thirty-two rows and the desk's
stage list today is twenty-eight. The difference is not the number; it is that
there is one list, each row has an owner and a verb, both readers' words are
on the same row, and no screen may print anything else for that moment.

### 4.5 How a stage is drawn

1. The stage word, once, in the reader's column. On a list it is the row's
   only state word; on a page it is the line under the heading.
2. Under it, the ball line: **Your move · ‹verb›** when it is the reader's,
   else **With ‹who› · ‹n days›**. Never both, never neither.
3. The place is the lead glyph and the pin. It has no colour.
4. The promise, where one runs: *back by 10-Oct-2026 · 12 days*, or *9 days
   past 10-Oct-2026*. One date, the binding one (§8).
5. Tone by the ball (§2). A row is never tinted by its place.
6. The same component draws the row, the case page's header, the movement
   page's header and the notification's first line.

---

## 5. Piles — the jobs each person's home is organised by

A tile is a job, named as the reader would say it, and its number is the
count of the reader's own moves in it. The rest of the pile is visible under
it, with whose move it is. Pressing a tile shows that job alone; the
sub-status select under it is the stages of §4.4 that are in it, each with its
count.

### Sales Admin — five jobs, which are Jorja's three questions

| Tile | Jorja's question | Stages in it | The number counts | The sentence under it |
|---|---|---|---|---|
| **New requests** | "new requests I need to process" | A2–A6 | A4 + A5 (yours) | *2 to review · 1 waiting for a unit · 3 with approvers* |
| **Shipping** | (getting them out) | B1–B5 forward, C1 | B1, B3, B4, B5 at Chennai | *3 to get out · Blue Dart collects 2 tomorrow · 1 waiting on a token* |
| **With customers** | "pending with customer, for how long" | C2, D1–D5 | D3 + D4 (returns to book) | *31 out · 4 due back within 15 days · 2 overdue* |
| **Returns** | "for which I have to book the return" | E1–E5, B1–B5 return, C3, F1 | E1, E5, B1–B4 return, F1 | *3 to book · 2 waiting on papers · 1 on its way home* |
| **Stuck** | "where else I am needed to unblock" | any stage whose ball has sat past its allowance (§5.1) | every row in it | *6 waiting on somebody else too long · oldest 14 days* |

A row can be in a job tile and in Stuck at once; Stuck is the union of what
needs a chase, and it is the Chase board, absorbed. The desk's home opens on
the first tile with work in it, not on everything mixed; "Everything" is the
last tab, with the job as a column.

### 5.1 When a wait becomes Stuck

Days since the ball arrived, by holder. These are the chase board's thresholds
today (`Dims.Api/src/domain/attention.ts`), gathered into one rule and
extended to the waits it does not yet count.

| Holder | Allowance | Then |
|---|---|---|
| reviewer or approver | 2 days | chase; the delegate is copied at 48 h already |
| carrier, for a token | 2 days | send the pickup request again |
| carrier, in transit out | expected transit + 4 days | ask the requester if it arrived |
| carrier, in transit home | 7 days | chase the pickup |
| requester, to confirm arrival | expected transit + 4 days | chase |
| requester, to install | 7 days from arrival | chase |
| requester or engineer, papers or de-installation | 7 days from the return being raised | chase |
| holder, to hand over | pickup date + 1 day | chase |
| Sales Admin, finished and undecided | 2 days | it is red on the desk's own tile |
| Chennai, GRN | 2 days from arrival | chase the demo room |

### Requester — two groups and a line

| Group | Stages | Reads as |
|---|---|---|
| **Your move** | A3, C2, D1, D3, D4, E3, E4, B5 return | a to-do list: one line per booking, the verb first — *Confirm the qCycler arrived at AIIMS · 3 days ago* |
| **Nothing to do** | everything else | grouped by the ball: *with Sales Admin (3) · with Feargal Butala (1) · on its way (1) · on demo (2, nearest back 10-Oct) · coming home (1)* |
| *Half-written* | A1 | a quiet line with a count and a link, never a tile |

Their words stay Forward and Return; no challan, case or desk step appears.

### Approver — unchanged

**Waiting on you** (cross-checks · approvals · more time) and **Decided**. The
approver's screens already answer the four questions.

---

## 6. One moment, seven names — today's vocabularies

The product uses these vocabularies for the same journey. Each was written for
one screen and is right on it; the reader meets all of them.

| # | Vocabulary | Where | Example, for a return raised and waiting on the engineer's report (S13) |
|---|---|---|---|
| 1 | Leg status enum, 23 | API, CSV export, search | `RETURN_REQUESTED` |
| 2 | Place words, 8 (`place.ts`) | the status pill on every row and card | *Free to move* |
| 3 | Desk stages, 28 (`today.ts STAGES`) | the stage select, the table's sub-line, the CSV | *Waiting on return papers* |
| 4 | Request states, 11 (`REQUEST_STATE`) | the desk's row for a booking | — |
| 5 | Requester stages, 24 (`REQUESTOR_STAGES`) | the requester's select and table | *Papers to send* |
| 6 | The one-thing chip (`oneThing.ts`, `chipForLeg`) | the chip on every row | *Waiting on the field service report* |
| 7 | Tiles: desk 4 + 1, cases 4, requester 4, chase 6, endings 4 | every landing | *Coming back* (desk) · *Coming back* (cases) · *Stuck* (chase) · *Needs you* (requester) |
| 8 | Rail stops, three sets | the movement, case and request pages | *Challan drawn — Sales Admin draws it* |
| 9 | Chase flags (`attention.ts`) | the chase board, the case page's tags | *Return raised, no challan drawn* |
| 10 | The state sentence (`stateSentence`, `wherePhrase`) | the request page, the case page's sub-line | *free to move, at Jodhpur · with Arjun Pike* |
| 11 | Notification titles (`notifications.ts`) | the bell, the mail | *CONFERENCE AV KIT M138 is coming home — CASE-2026-0010* |
| 12 | Phases, 10 (`journey/status.ts`) | internal, but they name the tiles | `returnDesk` |

Seven names for one moment, and two of them are not true: nothing is coming
home, and Sales Admin is not the one the challan waits on. Under §4.4 the
moment is **E3 — Waiting on the field service report · from Arjun Pike**
on the desk, **Send the field service report** for Arjun, and that is the
notification's title, the case page's line and the export's column.

What replaces each: 1 stays in the API and the CSV's "Leg status" column
only; 2 stays as the place (glyph and pin); 3, 4, 5, 6, 9, 10, 11 collapse
into §4.4's two columns plus the ball line; 7 becomes §5; 8 keeps its stop
labels, which are events, and the ring on the next stop says the ball line;
12 stays internal.

---

## 7. Touchpoints — today, and what they could be

A touchpoint is a sitting at the screen. The aim is fewer sittings, each of
which takes everything the person knows at that moment, in any order, and
infers what it can.

### Sales Admin, one forward leg

| Today (7) | Proposed (2–3) |
|---|---|
| Review: open the papers, reserve the unit, rates, pickup facts → pass | Review, as today |
| *(the approval draws the challan)* | *(as today)* |
| Send the pickup request: compose, copy into Outlook | **Ship it** — one worksheet on the movement, five lines in any order: the pickup request (composed and copied), the booking token, the e-way bill (number and paper), the docket (composed from the lines above), the dispatch (one date). Each line shows done / to do / not needed / waiting on the carrier. Typed facts persist. The gates read as the state of a line ("the docket cannot go without the e-way bill"), not as a refusal on a button that appears later. One sitting when the carrier answers the same day; two otherwise. |
| Record the booking (token) | *(a line)* |
| Record the e-way bill (number + file) | *(a line)* |
| Send the docket (tick papers, compose) | *(a line)* |
| Record the dispatch (date, AWB) | *(a line; an AWB from the slip implies the pickup happened, see below)* |
| Attach the waybill slip, for the GRN later | *(a line)* |

### The requester, one demo

| Today (up to 10) | Proposed (3–4) |
|---|---|
| Raise the request, attach the papers | Raise the request, as today |
| Log the installation call (compose a mail, record it) | asked once, in the arrival sheet, only for the four purposes that need it; the number is optional |
| Confirm it arrived (+ case number) | **Where is it now?** — one catch-up sheet whenever they open the booking after dispatch: *arrived on ‹date›* and, where it installs, *installed on ‹date›* (optional, work order optional). An installation date without an arrival date sets the arrival to the same day. One sitting instead of two, and it can be done a fortnight late. |
| Record the installation (+ work order) | *(the same sheet)* |
| Add the case number | optional, from the reminder |
| Finish the demo — where next? (+ engineer out?) | **answer the return reminder** (§8): *Finished — collect it* or *Need more time*, one tap from the mail or the app. Sales Admin books the return on the promise date whether or not they answer. |
| Book the engineer to take it out (mail) | asked by the desk, or by DIMS of Service directly (§9) |
| Record the de-installation | the "finished" answer already asks *has the engineer taken it out?*; otherwise the desk records it when the engineer's report arrives |
| Send the papers (FSR, feedback form) | the feedback form stays theirs, from the reminder; the FSR is Service's (§9) |
| Hand it over, record the dispatch | **Hand it over** — one tap from the "Blue Dart collects tomorrow" reminder, or the desk records it from the AWB / at the GRN |

### Sales Admin, one return leg

| Today (8) | Proposed (2–3) |
|---|---|
| Send it home (raise the return) | **Bring it back** — the return appears in the Returns tile 15 days before the promise (§8) and the desk books it from there; raising the return is the first line of the same worksheet |
| Attach the FSR when the requester does not | a line: *waiting on the field service report · from Case Log India · 6 days · chase* |
| *(the challan draws itself)* | *(as today)* |
| Send the pickup request | a line |
| Record the booking | a line |
| Record the e-way bill | a line, where over the threshold |
| Send the docket | a line |
| *(the holder records the dispatch)* | a line the holder's tap fills, or the GRN sheet asks *collected on* |
| Record the GRN (reference, condition, waybill slip, e-way bill on file) | Record the GRN, as today, asking the collection date if nobody recorded it |
| Close the case | automatic once the papers are in, as today |

### What can be inferred — checked against the API

Shashank's question: *installation completed means delivered as well; in
reality they are two events; on the app can they be inferred?* Yes, and the
list of such inferences is short. Each is a fact recorded late implying an
earlier one, never a fact assumed from silence.

| Recorded | Implies | Today | Change | Risk |
|---|---|---|---|---|
| an installation date | delivered, on or before that date | refused: `RECORD_INSTALLATION` is legal only from DELIVERED (`leg-state-machine.ts`) | make it legal from DISPATCHED; write `deliveredAt = installedAt` where empty | none to either clock — the demo clock starts at the installation anyway; the statutory clock started at dispatch |
| an AWB / waybill number (the slip Blue Dart hands over after the pickup) | the box was collected; dispatch date = the booking's pickup date unless told otherwise | the AWB is typed into the dispatch sheet, so it already rides the dispatch | prefill the dispatch date from the booking; a slip attached first fills the AWB | none |
| a GRN at Chennai | the return was collected | refused: `RECORD_GRN` is legal only from RETURN_IN_TRANSIT, so a holder who forgot to record the dispatch blocks the desk | the GRN sheet asks *collected on ‹date›* and records both | none — the statutory clock reads the GRN date only |
| a booking token | the pickup was asked for | already read that way (a token proves a booking) | — | — |
| the desk raising the return at the promise date | the holder has finished | already legal: `REQUEST_RETURN` from DELIVERED … OVERDUE without a release | the holder is told, and *Need more time* is their way to object | a process change, Jorja's own (§9) |
| "finished — already taken out" | de-installed | already recorded | — | — |
| a paper filed under the e-way copy | the e-way bill is recorded | already counts | — | — |
| the carrier's expected transit passing | delivered | **not inferred, and should not be** — a lost box is the case that matters | a one-tap *It arrived on ‹date›* from the reminder; the desk may record it from the carrier's proof of delivery | — |
| a shipment that left without DIMS (booked, dispatched, docket mailed from Outlook) | everything up to the dispatch | refused at every gate | **a decision** (§9): accept the facts with a flag on the movement ("dispatched without a docket on file") rather than refuse to record what has happened | audit — the flag is the honest record |

**A reply is a sitting people already make.** Every reminder in §8 can be
answered by replying to it in words, and the carrier answers the pickup
request by mail. The AI seam (brief §3.7, as Sample Ordering and the AFE
Workbench have it: off and invisible until IT turns it on) reads those replies
and any paper somebody uploads, and proposes the facts — *arrived 22-Sep,
installed 24-Sep* — for a person to confirm with one tap. It never records on
its own.
For the requester that turns the catch-up sheet into the reply they were
going to write anyway; for the desk it fills the worksheet's Booking line
from Blue Dart's answer.

The principle: **gates guard the acts DIMS performs** — drawing a challan,
sending a docket, letting a dispatch be recorded *before* it happens — and
**facts recorded after the event are accepted**, with what was skipped said on
the movement. Refusing to record a truth does not undo it; it sends the desk
back to the spreadsheet.

---

## 8. Reminders that carry the move

Jorja: *the system should send them reminders automatically, 15 days before,
without me chasing.* What today does, from `notifications.ts` and the hourly
job in `jobs.module.ts`:

- The only automatic reminder about a demo's end is `LEG_REMINDER`, sent to
  the requester when the leg is marked DUE_SOON — at 85 % of the allowance,
  which is about 13 days before on a 90-day purpose and 6 days before on a
  45-day one — and once more when it goes OVERDUE. Sales Admin is not on it.
- The date the requester gave at booking (`plannedReturnDate`) is watched only
  by the chase board's flags, which are on the desk's screen and mailed to
  nobody.
- The desk hears nothing automatic until the statutory alert at 150 days.

Proposed, one rule: **the promise** is the earlier of the date the requester
gave and the purpose's allowance from installation (`domain/promise.ts`, which
exists). Reminders run from it, to both people, and each carries its answer.

| When | To | Says | The answer, one tap |
|---|---|---|---|
| dispatch | requester | On its way · due around ‹date› | — |
| expected arrival + 2 days, silent | requester | Has the ‹instrument› arrived at ‹customer›? | *It arrived on ‹date›* · *Not yet* |
| arrival + 3 days, installs, not installed | requester | Is it installed? | *Installed on ‹date›* · *Engineer not been yet* |
| **promise − 15 days** | requester **and** Sales Admin | ‹instrument› is due back from ‹customer› on ‹date› | requester: *Finished — collect it* · *Need more time*; the desk: the row enters **Returns · Book the return** |
| promise − 7, promise day | both | same, shorter | same |
| overdue, weekly; the manager copied at 14 days | both | ‹n› days past ‹date› | same |
| the return booked | the holder | ‹carrier› collects on ‹date› — hand over the box with the papers | *It has gone (‹date›)* |
| in transit home + 7 days | Sales Admin | no GRN yet | *Chase* |
| 150 / 180 days | both | unchanged | — |
| approval waiting | approver, then delegate, then desk | unchanged | — |

Two consequences for the design. The desk's Returns tile fills from the
calendar, not from the requester's memory — which is the shape of Jorja's
question. And a requester who does nothing but answer reminders can complete a
demo: arrived, installed, finished, handed over — four taps.

---

## 9. Decisions this asks of the business

1. **The return is scheduled by the promise.** At 15 days before, the case
   is Sales Admin's to book; the holder is told and may ask for more time.
   Today the desk waits for "finished". (Jorja's own ask; confirm it.)
2. **Facts after the event are recorded, not refused**, with a flag naming
   what was skipped (§7, last row). Audit implication: the flag is the record.
3. **Whose is the field service report.** It blocks most returns and DIMS
   can only ask the requester for it. A Service mailbox DIMS can write to, or
   a FIELD_SERVICE role, ends that; the schema assumes one of the two.
4. **15 days for every purpose**, or 15 for a 90-day one and 7 for a 45-day
   one? The sheet's allowances are 90 (Evaluation, both stand-bys, Tender), 45
   (Demo/Trunk, Internal, Marketing) and none (Regulatory).
5. **The Cases screen and the Chase board.** Under §5 the desk's home
   answers both; Cases becomes the record (a table, searched by challan or
   serial) and the Chase board becomes the Stuck tile. Keep the addresses.
6. **Booking facts read by a model.** The AI seam (brief §3.7 — Sample
   Ordering's `ModelProvider` and the AFE Workbench's boundary, not something
   DIMS has had) sends a reply's words or an uploaded paper — customer names,
   dates, a token — to an Azure AI Foundry deployment in the tenant to propose
   fields. The security review decides whether it may; until then the seam
   stays off and invisible, and the typed field is what runs.
