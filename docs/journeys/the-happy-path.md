# J1 — A booking, from nothing to closed

[← back to the cast and the patterns](README.md)

**The trigger.** A customer in Mumbai agrees to a 90-day evaluation of a
GelImager.

**What success looks like.** The instrument is at the customer on the date
promised, back in Chennai inside 180 days, with every paper an auditor asks
for — and nobody had to ring anybody to find out what happened next.

Sixteen stages. Five people, two of whom have no DIMS account.

---

## 1. Where is it going?

**Arjun, on the wizard's first screen.**

He types `TATA MEMORIAL`. Two rows come back with the *same name* — "TATA
MEMORIAL HOSPITAL-BOMBAY · Mumbai · 0001905210" and "… · Parel, Mumbai ·
0002905211" — and a third whose city is listed as "INDIA". Nothing in a row
tells him which site is which: no street, no GSTIN, and the SAP customer code
means nothing to a salesperson.

He picks the Parel row. The address fills from the master: street "Tatal
Memorial Centre" (SAP's own typo, shown faithfully), city "Parel, Mumbai",
state Maharashtra, pin 400012 — and **GSTIN empty**, with nothing said about
it. That is the one fact Finance will ask about, and the challan will print an
unregistered recipient.

**Puts them off**

- The step opens with **nine controls at once** — name, street, city, a
  36-entry state dropdown, pin, receiver, mobile, GSTIN, party chips — on the
  first screen a requestor ever sees. "One question, one control" is the
  principle everywhere else in the wizard. (S2)
- Two identical names and no way to tell them apart. (S2)
- The yellow "No name at the gate" warning appears while he is still typing the
  customer's name, and the blocked-reason under Continue has already switched
  to a complaint about the city. Feedback fires before he has finished the
  first field. (S3)
- No GSTIN on file and nobody says so. (S2)
- The pin-code and city suggester that the architecture describes is **not
  wired here** — the state is a raw dropdown and the pin a plain box. (S2)

**What it should do.** Search first, and reveal the address block only once a
row is picked or "not in SAP" is chosen. Rows disambiguated by street and the
last four of the GSTIN. A reveal that says *no GSTIN on file — the challan will
print an unregistered recipient*. Validation after the field is left, not per
keystroke.

---

## 2. What do you need?

**Arjun, choosing an instrument.**

The step opens on an empty search box against a catalogue of 188 products. No
browse, no categories, no recents. He has to already know the name.

He types `gelimager`. The row for GELIMAGER GO reads:

> 56962516 · all 3 free · i…

The rest — instrument, LSG, from ₹2,01,787, HSN 90275090, 18% IGST — is
truncated at 1440px, because the identity line gets about 300 pixels. There is
no tooltip. Meanwhile the panel beside it says **1 free**, and the row says
**all 3 free**. Both are true (one is product-wide, one is at this pickup
point) and nothing explains the difference.

**Puts them off**

- A blank page with no way to browse. (S2)
- Two contradictory counts. (S2)
- The facts that were deliberately added to this row are unreadable. (S2)
- "₹10,000" on another row is the standard movement value, unlabelled — it
  reads like a price. (S3)
- Clicking a row toggles it into the basket with no visible change on the row
  itself. (S3)
- The basket spells out "Acme Life Sciences India Pvt Ltd — Chennai demo
  room, Chennai" twice; the same 50-character string appears three times on one
  step. (S3)

**What it should do.** Browse chips on an empty query — instruments,
accessories, nearest free. A two-line row, so nothing truncates. One count,
worded: *1 free here · 3 in the fleet*. The warehouse called "Chennai demo
room".

---

## 3. What is it for?

**Arjun, picking a purpose.**

Eight purpose chips. He picks Sales — Evaluation. Then he is asked **whose
division**, LSG or CDG, with no default — although his own account says LSG.
Continue is blocked until he answers: *"Pick the division — it decides who
approves."*

Three good things appear: the allowance (90 days from installation), who
approves it, and the papers this purpose needs, each with its own Attach
button.

**Puts them off**

- Asked a question the system already knows the answer to, and blocked until he
  answers it. (S2)
- The papers are listed here **and again** at step 6. Two steps, one job. (S3)
- Anything attached here is held in memory until a draft exists, so a reload
  loses it, and nothing says so. (S2)

---

## 4. When?

**Arjun, typing two dates.**

A demo date and a back-by date. The line underneath does the arithmetic against
the allowance — but only to complain: if the gap is inside the allowance there
is no confirmation at all, just silence.

Pressing **Continue** here creates the draft on the server. He is told so
twice, simultaneously: a green panel and a toast carrying the identical
sentence, *"Saved as REQ-2026-00450. Nobody sees it until you send it."* The
sidebar count jumps from 8 to 9, because a draft counts as something that needs
him.

**Puts them off**

- **The two dates he just typed are never shown again.** Not on his own request
  page, not to Jorja at review, not to Feargal at approval. The card reads a
  different pair of fields from the ones the wizard writes. The plan he made is
  invisible to everybody. (S1)
- Silent server write. (S3)
- The same sentence twice at once. (S3)

**What it should do.** A green line confirming *53 days with the instrument —
Sales — Evaluation allows 90*. Those dates carried onto the request card as
"planned", so the reviewer and the approver see what was promised. One
confirmation.

---

## 5. Send it

**Arjun, on the review-before-submit step.**

The card shows the line, the address, the chips, the note and the two papers —
and not the dates. The chip "No name at the gate" is stated as a fact rather
than offered as a fix.

He submits. His hub then says **"7 need you. 6 are with Sales Admin"** — and
six of those seven are month-old abandoned drafts, three of them addressed to
the Chennai warehouse, which a submit would refuse anyway.

**Puts them off**

- "Needs you" is polluted by drafts nobody will ever finish. It should mean the
  process is waiting on him. (S2)
- "No name at the gate" with no way to act on it from here. (S3)

**What it should do.** A quiet Drafts pile with ages and a bulk delete. "Add a
name" as a link back to step 1.

---

## 6. The review

**Jorja, on Today, two seconds later.** The hand-off is instant and clear:
*"Two to check · REQ-2026-00450 · Review it · today"*. This works well.

He opens it. Four tiles — Papers, Units, Rates, Pickup — one open at a time.
Opening a paper *is* the acknowledgement; the server records who opened what.
The green button names the approver: **Pass — send to Feargal Butala**.

**Puts them off**

- While anything is outstanding the button is greyed with the server's own
  sentence beside it — but **only the first one**. Open every paper and the
  sentence changes to "A unit has to be reserved". The tiles show all four
  states; the sentence names one. (S2)
- Opening a PDF puts focus inside the viewer's iframe, and **Escape then does
  nothing** — the viewer can only be closed with the mouse. (S2)
- No planned dates on the card. (S1, same as stage 4)
- The identity line reads "Sales — Demo / Trunk Stock · LSG · for Arjun
  Pike · Sales" — "Sales" twice, as purpose and as function. (S3)

---

## 7. The approval

**Feargal, on his phone, from an email link.** This is the only DIMS screen most
approvers will ever see.

**At 375px the queue is unreadable.** The request title renders as "R…" and the
requestor as "Arp…". The row keeps its desktop column layout and squeezes the
text to a few pixels while the chips take the width. (An earlier check for
horizontal overflow passed — because the text was truncated, not because it
fit.)

The decision page itself holds up: title, six chips, the request card, the
units, and a sticky footer with Approve and Turn it down. But the exposure chip
— *"Arjun Pike has 9 cases open · 1 over…"* — truncates exactly where the
useful part starts, and that is the fact the business calls the most important
input to the decision.

He approves. One press. **Approving draws the challan in the same act**, and
draws nothing else. Jorja's To ship shows DEMO/237/26 immediately.

**Puts them off**

- The first screen he sees is broken. (S1)
- The most useful fact is the one cut off. (S2)

---

## 8. Getting it on the road

**Jorja, on the movement page.**

The route across the top shows where it has got to. **Next** is one green
button and everything below it is what that button needs. This structure is
right and it works.

Three things go wrong around it.

The **rail rings the stop just reached**. Book the pickup and "Pick-up booked"
rings yellow — which reads as *to do*, immediately after doing it. The
requestor's version of the same component rings the *next* stop. One component,
two meanings.

The **pickup sheet is two stages in one**: "Ask the carrier" draws the Blue
Dart form in a new tab, and "What they gave back" takes the booking token. The
fields are labelled by placeholder, so the label vanishes once you type. Boxes
and weight typed here are lost if the sheet is dismissed before the form is
drawn.

After booking, the toast says *"Pickup booked with Blue Dart. **Send the docket
next.**"* while the page's own Next card says **"Record the e-way bill
number"** — and dispatch is blocked on the e-way bill, so the page is right and
the toast is wrong. Two hard-coded sources of "what's next", disagreeing.

**Puts them off**

- Contradictory next steps on one screen. (S1)
- Typed data lost on a stray click — a click anywhere outside a sheet closes it
  and discards everything. (S1)
- The ring reads as to-do. (S2)
- The e-way bill requirement (₹2,01,787 is over the ₹50,000 threshold) is never
  stated up front; it appears only as the reason dispatch is refused. (S2)
- "FOR CEDAR LIFE SCIENCES PVT LTD → Log the installation call" is offered while the box is
  still in Chennai. (S2)
- The sub-line repeats the full legal name of both ends, over two lines, and
  the rail repeats it under two stops. Eight stops wrap onto a second row even
  at 1440px. (S3)

---

## 9. The docket

**Jorja, composing the email that sends the box on its way.**

The preview is genuinely good: it composes through the same code the send uses,
so it cannot drift from what goes out, and the sender can edit subject and body
with the audit recording what was actually sent.

But it is addressed **to constance_condron@example.com** — the requestor, in
Ahmedabad — for a box standing in Chennai. This is a silent fallback: the
warehouse has no mailbox on file, so DIMS picks the requestor and never
mentions it. The body says *"**BLUEDART** will collect…"* — the carrier's code,
in prose, in a mail a customer may be forwarded.

And **the requestor's own papers are ticked by default**: the customer request
letter, the authorisation form, the signed evaluation agreement. Internal
documents, travelling to whoever hands over the box. The desk's own papers —
the waybill slip, the e-way copy — were *not* attached, and nothing warned. A
₹2 lakh consignment's docket went out with the e-way number but no e-way copy.

**Puts them off**

- Wrong recipient, silently. (S1)
- Internal papers in the envelope by default, the ones that should be there
  left out. (S2)
- A raw carrier code in prose. (S3)

**What it should do.** Say the fallback and why, with a link to fix it. Tick
the challan and the desk's papers; leave the requestor's unticked with a line
saying why. Warn when a consignment over the threshold has no e-way copy
attached. Carrier names from one table, shared with the API.

---

## 10. Dispatch

Part B of the e-way bill is attached *after* the docket has gone — and the card
for it says **"Sent with the docket"**. It was not. The label is applied to
every held paper once the docket has a timestamp, regardless of when the paper
arrived. (S1)

The dispatch itself is recorded cleanly. The clocks flip to "GST LIMIT day 0 of
180", Next goes quiet — *"Nothing here needs you."* — and the toast says
*"Dispatched. Constance Condron confirms when it arrives."* All correct.

---

## 11. It arrives

**Constance, the holder, opening DIMS for the first time.**

His hub reads *"Constance, your requests. One needs you."* — **two minutes after
dispatch**. The row says "on its way — confirm when it arrives" and it is
already filed under Needs you with "1 to confirm arrived". A truck takes days.

He opens it. The rail is correct here — the requestor's version rings "With
you", the next stop. The sub-line is good: *"On its way to you — left Chennai
20-Sep-2026."*

But **NEXT shows "Log the installation call" as the big green button** and
"Confirm it arrived" as a quiet pill beside it. His hub told him the opposite
thirty seconds ago.

**Puts them off**

- False urgency the day of dispatch. (S2)
- The wrong primary action — and this is the same wrong primary at every stage
  of his journey. (S1)

**What it should do.** A time-aware nudge: blue *"on its way · due around
24-Sep"* until the expected transit has passed, then yellow *"has it arrived?"*.
The green button is the journey's next stop; stay actions go under "Meanwhile"
with a line saying why they are worth doing.

---

## 12. Installation

He confirms arrival — a good sheet, date defaulted to today, capped at today,
one consequence line. Then records the installation, which is what opens the
demo window.

Now the screen tells him the same thing three times: a countdown reading "90
days 08:56:25", a sub-line saying "demo day 0 of 90 · back by 19-Dec-2026", and
a chip saying "back by 19-Dec-2026".

**Puts them off**

- The same date three times in the first screenful. (S3)
- Seconds ticking on a 90-day horizon. (S3)
- "Record the de-installation" is offered the minute it is installed. (S2)
- The primary is *still* "Log the installation call" — and a requestor does not
  know what Case Log India is or why this is being asked of them. (S1)

---

## 13. "I'm finished"

**Constance, ending the demo.**

The sheet asks "Finished with it?" with a toggle reading **Not yet / Already
out** — and the button that dismisses the sheet is also labelled **Not yet**.
The same two words, two meanings, one sheet.

Afterwards the page says *"Finished. Sales Admin is arranging the pickup."*
Nothing is being arranged: the return has not been raised, two return papers
are missing, the de-installation is not recorded, and the desk's own view says
"Decide where it goes next".

The RETURN rail appears, which is good. But the primary button is *still* "Log
the installation call", on a finished demo.

From his side this is one act with one question — home, or somebody else wants
it — and DIMS makes it two decisions he has to remember to complete.

**Puts them off**

- Two verbs, one act; the same word for both. (S1)
- A false state sentence. (S1)

**What it should do.** One sheet: *Finished — where next?* with three answers —
back to Chennai, someone else wants it, or let Sales Admin decide — plus "has
the engineer taken it out?" when it was installed. A true sentence for each
answer. *(Settled 20-Sep-2026; see [decisions.md](decisions.md).)*

---

## 14. The return is raised

**Constance, after choosing "send it home".**

The page says *"Coming back. Your part is done."* and NEXT says *"Nothing to do
here — Sales Admin has it."*

Directly below, PAPERS lists **two documents for him to attach** — the field
service report and the customer feedback form — which are exactly the papers
blocking the return challan. And "Record the de-installation" has vanished from
his actions, because the live movement is now the return leg and that action
lived on the forward one. So he can no longer record the thing the challan
needs.

Done and not done, on one screen. The toast says *"On its way home. You are
done with this one."* Nothing is on its way.

**Puts them off**

- The contradiction. (S1)
- He loses an action the process still needs from him. (S1)

---

## 15. The return desk

**Jorja, on the movement page for the trip home.** *This is the best moment in
the product.*

The heading says "No challan yet". The green button is not "Draw the return
challan" — it is **"Attach the field service report for the de-installation"**,
because that is the thing in the way. *Draw the return challan* sits beside it,
greyed, carrying the server's own sentence saying why.

He attaches the report. The challan draws itself: the heading flips to
RET/076/26, the value appears, the rail advances, and Next becomes "Record the
pickup booking". Nobody had to work anything out.

Two small things spoil it. The attached FSR lands under "Also in the envelope"
as a loose desk paper, because the desk pressed the button — it is a return
document the requestor owes and there is no card for it. And the clocks card on
a return leg reads "DEMO · not installed", when the demo is over.

---

## 16. Home, and closed

The GRN is recorded at Chennai — reference, condition, and the option to block
the unit if it came back damaged. The case is closed. The GST clock stops at
the GRN, not at the close.

Not walked this pass; reviewed in the source and correct.

---

## Where the desk loses time, across the whole journey

One thing does not belong to any single stage. **The shipping queue carries no
sense of time.** A movement that has been ready to dispatch for four days looks
exactly like one that became ready this morning. The review queue says "31
days" and the approval queue says "Oldest has waited 30 days" — the desk's own
queue says nothing at all. Rows mix forward movements and returns with no
visible direction.
