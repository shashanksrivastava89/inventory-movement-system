# The other eleven journeys

[← back to the cast and the patterns](README.md) · [J1, the happy path](the-happy-path.md)

J1 is the journey everything else is a variation on. These are the variations —
the ones where somebody is not free, somebody says no, something breaks, or
somebody just wants to look something up.

---

## J2 — Sales Admin raises it for somebody else

Jorja raises a booking on behalf of Constance, who is in Ahmedabad.

| Stage | What happens | Verdict |
|---|---|---|
| Who is it for | "Myself — Jorja Dornan / Someone else", with a people search | **Good.** The right first question, and it has no default |
| Ownership | Constance owns the case; the docket, the reminders and the statutory alert all go to him | Correct by design — the division follows the person, not the desk |
| Constance's first visit | Lands on his hub with one row and two notices | **Good.** This is how a new user should arrive |

**The problem is inherited from J1 stage 9.** The docket for a box standing in
Chennai is addressed to Constance in Ahmedabad, because the warehouse has no
mailbox on file and DIMS falls back to the case owner without saying so. Here
it is at its most visible: Constance never saw this request being written, and the
first thing DIMS sends him is a courier instruction for a box he has never
seen. **(S1)**

**What it should do.** Give the demo room a `contactEmail`, or — until that
exists — say it in the preview: *"The demo room has no mailbox on file, so this
goes to Constance Condron"*, with a link to Master data.

---

## J3 — Nothing free, or two people want the same unit

REQ-2026-00033 has been sitting for **31 days** because the only unit of the
product is out on another case.

| Stage | What happens | Verdict |
|---|---|---|
| Review | The Units tile says "2 lines have no unit". "Pick a different unit" opens a sheet whose only option is disabled: *"No serial · Chennai demo room · In use on CASE-2026-0016. It comes free when the holder says the demo is finished"* | **Dead end (S1).** A sheet with one disabled choice and a verb that cannot be pressed |
| Why | The page never says *why* there is no unit, or what Jorja should do about it | **(S1)** |
| Waiting | Arjun sees "with Jorja Dornan · checking · 31 days". Jorja sees "Review it · 31 days" | Both know it is old. Neither is told it is **stuck** — those are different things **(S1)** |
| Contention | Two requests claim one unit; the first pass wins and the loser is told | Reviewed in source, works. But the loser's own page does not mention the competition |

**What it should do.** The tile carries the answer and the two real options:
*"The only unit is on CASE-2026-0016 until the holder finishes (est.
02-Nov)."* — with **Hold it for stock** and **Tell Arjun** as buttons. A request
with no stock for a week becomes a chase-board row in its own right. When the
unit frees, the requestor is told without anybody remembering to tell them.

---

## J4 — Turned down, withdrawn, copied

| Stage | What happens | Verdict |
|---|---|---|
| Turn it down | A reason sheet at review; the requestor is notified | The reason reaches them **only** through the bell or the email body — it is not on the request page **(S2)** |
| Withdraw | A quiet foot link, and a sheet that states the consequence | **Good** |
| Start a copy | Clones everything except the lines, and lands on step 3 | **Good.** This is the way out of the one-pickup-point rule, and it carries the papers over so nobody hunts for a PDF twice |

**What it should do.** The turn-down reason belongs on the request page's
sub-line and on the card, where the person who has to act on it is looking.

---

## J5 — Onward move: customer A to customer B, then Chennai

| Stage | What happens | Verdict |
|---|---|---|
| Decide | The case page offers "Send it to another customer" and "Send it home", each with its reason | **Good** |
| Statutory check | *"Past the 180-day limit — it should go home, not on"* | **Good.** Exactly the right thing to say at exactly the right moment |
| Who owns the new booking | **Every person in the directory as a chip** — 55 of them, from Sheila Keary to Clodagh Laurensonhennessey, with no search | **Unusable (S1)** |
| Where it goes | No results until you type — the opposite behaviour to the field above it | Inconsistent **(S2)** |
| Chennai typed as the destination | Refused, with "Send it home instead" | **Good** (reviewed in source) |
| Afterwards | The reminders keep going to the first requestor, not the new holder | Open question — a process decision, not a UI one |

**What it should do.** Reuse the people search from "who is this request for".
It already exists, three screens away.

---

## J6 — Cancel after dispatch

The instrument has left. The customer changes their mind.

| Stage | What happens | Verdict |
|---|---|---|
| Requestor asks | A quiet "Ask to cancel" foot link with a note field | Works, but afterwards their page says nothing about it — only a toast, which is gone **(S2)** |
| Desk sees | A chip: "Arjun asked to cancel", and two doors on the case | Reviewed in source, correct |
| Cancelling the movement | Reason chips, a note, and an acknowledgement toggle | **Good.** The challan number is burnt and the document kept as issued, which is the rule working |

**What it should do.** A sub-line on the requestor's page: *"You asked to cancel
on 20-Sep. Sales Admin decides."*

---

## J7 — The return that waits on an engineer

The demo is over. The return challan cannot be drawn until the field service
report exists, and the FSR belongs to an engineer who has no DIMS account.

| Stage | What happens | Verdict |
|---|---|---|
| The requestor's view | "Attach it" rows under PAPERS, with the line *"Sales Admin attaches the engineer's report if you do not have it"* | This is the **only** place in the product that says whose job the FSR is **(S1)** |
| The desk's view | A big green "Attach the field service report" | **Good** — see J1 stage 15 |
| Between them | Neither party knows who actually has it, or whether anybody has asked | **(S1)** |
| De-installation | Recordable by the desk only after the return is raised — and the requestor loses the action at exactly that moment | **(S1)**, see J1 stage 14 |

**What it should do.** A named owner per missing paper: *"Field service report —
Field Service, asked 20-Sep"*, with a chase button that writes to the service
mailbox. And the requestor keeps the de-installation until it is recorded.

---

## J8 — The 180-day wall

CASE-2026-0005 is **51 days past** the statutory limit. The instrument is at
Hyderabad with Arjun.

| Stage | What happens | Verdict |
|---|---|---|
| The case page | *"Free to move, at Hyderabad · with Arjun Pike"*, chips for "Past the 180-day statutory limit" and "Return raised, no challan drawn", and the GST clock reading **"51 days over"** | The case page itself is honest |
| Today's summary | Files it under Running late as **"1 near the 180-day limit"** | **A case 51 days over is not near the limit (S1).** The count treats negative days as small positive ones |
| Chasing | *"Last reminder 30d ago · 1 so far"* | The system's own escalation did not escalate **(S1)** |
| The end | The case becomes AT_RISK and Finance must raise a tax invoice — but nothing in DIMS records that having happened | The process has no ending. Open question |

**What it should do.** Word it by sign: *"51 days past the limit"*. An
escalation ladder after N unanswered chases. And a place for Finance to record
the invoice, which moves the case to CONVERTED_TO_SALE and takes the unit off
the register — otherwise breached cases accumulate forever.

---

## J9 — Damaged, lost, written off

| Stage | What happens | Verdict |
|---|---|---|
| GRN with damage | Condition chips, and a path to block the unit | Reviewed in source, correct |
| Write it off | A quiet foot link, a reason, and *"Finance has been told"* | It is an **acknowledgement, not an approval** — open question whether that is enough |

---

## J10 — Looking things up

| The question | Where it is answered | Verdict |
|---|---|---|
| "Where is serial X?" | Search | Works, lands on the right screen. The result detail leaks a lower-cased enum — "return leg raised" **(S3)** |
| "What is late, and why?" | Chase board | **Good.** Four piles, each row carrying its action. The same rows should appear on Today's Running late |
| "Give the auditor March to June" | Dockets → export | A period sheet, a zip and a manifest. Long exports have no progress feedback **(S3)** |
| "Does this product have an HSN?" | Master data | **Good** |
| "Why did nobody get the mail?" | Mailbox | *"51 emails composed · none sent — no mail transport here"* is honest. But the tiles beneath read 10 · 10 · 10 · 10 against a heading of 51, because of a per-kind cap **(S2)** |

---

## J11 — First contact, and every day after

| Moment | What happens | Verdict |
|---|---|---|
| Opening the app | The persona comes from the account's roles; `?devUser=` deep links work | **Good** |
| **The bell** | 743 unread for Jorja, 591 for Arjun, 169 for Feargal. The six newest are genuinely useful and each links to the right screen — but **the notice titles are white on white** and cannot be read at all. Only the bodies show | **(S1)** and **(S2)**: invisible titles, and a count nobody can act on |
| Empty states | Today and the requestor hub say sensible things | **Good** |
| Loading states | Seven look-up screens say "Nothing is out", "0 events", "Nothing needs you" **while they are still loading** — a false all-clear | **(S2)** |
| The browser tab | Every tab in every window reads "DIMS" | **(S2)** |

**What it should do.** A notice dies with the thing it was about. Opening a
case marks its notices read. The badge counts only what needs the person, not
everything that ever happened. And the panel gets its own ink colour, which is
a one-line fix.

---

## J12 — Interruptions

What happens when real life gets in the way.

| Moment | What happens | Verdict |
|---|---|---|
| Reload mid-wizard | The answers survive; files attached before the draft existed are lost, silently | **(S2)** |
| **A stray click on a form** | The sheet closes and everything typed into it is gone. No warning, no confirmation. This affects every form in the product | **(S1)** |
| Escape inside a PDF | Does nothing, once the document has focus | **(S2)** |
| Two people, one unit | The soft reserve holds it; the loser is told by name | **Good**, and tested |
| The connection drops | *"Could not reach DIMS"* and a Try again | **Good** |
