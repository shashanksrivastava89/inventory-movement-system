# DIMS — a worked end-to-end demo

One instrument, one customer, one case, followed from "we need a GelImager in
Bhopal next week" to the unit back on the Chennai shelf and the case closed. It
runs in about 20 minutes at a walking pace, or 8 if you skip the asides.

Everything below is real: the personas are seeded accounts, the customers come
from the SAP extract in `master-data/`, the challan numbers are drawn from the
live statutory series, and the emails are composed and queued for real. Nothing
is mocked and nothing is a screenshot.

**Before you start.** `npm --prefix src/Dims.Api run seed` if this is a fresh
database, then start the app (`dims-local` in `.claude/launch.json`, or
`node src/Dims.Api/dist/main.js`) and open it. Switch personas with the
**Viewing as** control at the bottom of the sidebar — this environment has no
sign-in, which is what lets one person play all five parts.

The five parts:

| Persona | Who they are | What they do here |
|---|---|---|
| **Sales — Arjun Pike** | The requestor | Asks for the instrument, installs it, finishes with it |
| **Sales Admin — Jorja Dornan** | The desk | Reviews, draws the challan, sends the docket, records everything physical |
| **Approver — Feargal Butala** | LSG approver | Approves or rejects |
| **Master data — Shashank Srivastava** | System admin | Only if you want to show the audit log or the settings |
| **Finance Assets — Ebony Caffrey** | Asset master | Not needed for this script |

---

## The one-sentence version

> A booking is a request; approving it draws the challan and nothing else; a
> person sends the docket; two clocks run — the statutory 180 days from the day
> it leaves Chennai, and the demo allowance from the day it is **installed** —
> and the case does not close until the instrument is back at Chennai and booked
> in.

If a demo has time for one point, that is the point. Everything else on the
screen exists to make one of those clauses true.

---

## Act 1 — The booking (Requestor, ~4 min)

**Viewing as: Sales — Arjun Pike → New request**

1. **Step 1 is the customer.** Type `MED SCIENCES-BHOP` and pick
   **ALL INDIA INST OF MED SCIENCES-BHOP**. Nothing else on the form exists yet.

   > *Say this:* the customer decides what there is to be had. Free stock is
   > ranked against their address — same pin code first, then same city, then
   > same state — so asking anything else first would be asking somebody to fill
   > a form before knowing whether the instrument exists.

   **Aside worth 20 seconds:** search `ZZZ` instead and the form offers
   *"Not in SAP yet? Add them for this request."* SAP owns the customer master;
   DIMS surfaces it. That path adds a row marked **Not in SAP** for this booking
   and can never edit a SAP-sourced record.

2. **Step 2 is the shop.** Type `gelimager go`. Read the row out loud before
   touching anything: **catalogue number · description · 📍 where the free ones
   stand · how many are free**.

   > *Say this:* that row is the whole design argument. It answers "can this one
   > come to me" before a single other field is filled.

   Click the row — the whole row, not a button — to add it. Click it again to
   take it out. Or work it from the keyboard: ↑ ↓ through the matches, Enter to
   add, Enter again to remove.

   Add **two**. The row goes tinted, says **× 2 in your basket**, and the count
   beside it drops. Add until it says **No more free** on a button you cannot
   press — DIMS never offers "Add another" for a unit that does not exist.

   **The one-pickup rule.** Search `gelview go` — it is free in two places, so the
   row opens a card each and asks which. Pick one and watch every other match
   re-answer itself against that choice: anything standing elsewhere leaves the
   list and reappears underneath as *"1 other match stands somewhere else"* with
   the reason and the way out. One request is one waybill, one docket and one
   person standing next to one box.

3. **Steps 3 and 4** — division **LSG**, purpose **Demo / Trunk Stock**. Watch
   the consequences that appear under the answer: the allowance, the approver,
   the papers required, both clocks. Every number in it comes from the category master, so changing a rule
   is a data change and not a release.

4. **Step 5 — who receives it.** Seeded from the master and editable; what you
   type is what prints. Try the pin code field: type `4620` and pick a
   suggestion — city, state and pin fill together, spelled the way the master
   spells them. Type `999888` and it says a new site is fine.

   > *Say this:* the state is the closed list of the three, because it decides
   > whether the challan carries CGST plus SGST or a single IGST line.

5. **Save draft and attach papers** → the reference appears (`REQ-2026-…`).
   Attach what the purpose demands. The gate is hard and names each missing paper
   inline where the button would be. Then **Submit**.

   > *Say this:* no return-by date has been promised, and that is deliberate. The
   > demo window starts when the instrument is **installed**, which is on the far
   > side of an approval, a courier and an engineer.

---

## Act 2 — Review and approval (Sales Admin, then Approver, ~4 min)

**Viewing as: Sales Admin — Jorja Dornan → Today**

6. The booking is at the top of **Today** under what needs you. Open
   **Review the booking**.

7. Read what the requestor sent, settle any contention (two colleagues can claim
   the same unit — soft reserves never block each other, and the desk breaks the
   tie), check the rates. **Pass** sends it for approval on its own.

   **Aside:** try swapping the unit for one in another city. It refuses, by name,
   with both places — the one-pickup rule is re-checked after a swap, not just at
   submit.

**Viewing as: Approver — Feargal Butala → Waiting on you**

8. Approve it. Read the panel first: it carries the category's allowance and the
   case's statutory position, because those are the two facts an approver is
   actually deciding against.

9. **Approving draws the challan and nothing else.** Go back to Sales Admin →
   the **movement page**. There is a challan with a real number from the
   gapless statutory series, and there is *no* pickup sheet and *no* e-way bill
   request.

   > *Say this:* the carrier booking happens in the carrier's system and the
   > e-way bill happens on the government portal. Both come back as papers
   > somebody uploads. DIMS does not draw a paper claiming it did a thing it did
   > not do.

---

## Act 3 — Getting it out of the door (Sales Admin, ~5 min)

**Viewing as: Sales Admin — Jorja Dornan → Today → To ship**

10. **Book the pickup.** The pickup request is a mail: **Copy the message**
    and paste it into Outlook, where the form lands as a table. Record the
    booking token the carrier sends back; the waybill comes later, on the slip.

11. **Record the e-way bill** if the consignment is over the threshold — the
    number and the portal's file together, because a number with no paper
    behind it is how a docket once left without the bill. The panel keys off
    the value, not off a flag somebody remembered to set.

12. **The docket.** This is the best 90 seconds in the demo.

    - It says **who** it is going to, by name and address, before you press
      anything — and To and Cc take anybody. Type the carrier desk's own
      address and it says, in words, that it is outside Acme.
    - Above the threshold it will not go without the e-way bill in it, and it
      says so beside Send.
    - Tick and untick the papers. A slip that turned out to be for the wrong
      consignment should not travel just because it exists.
    - Click **Read or edit the message**. The composed text appears — and it is
      editable. Add a line: `Gate closes at 16:00 — ask for Katie Gorman.` Put a link
      in with `[the challan](https://example.com/challan)` and watch the
      *As it will read* panel render it.

    > *Say this:* the desk knows things the composer cannot. A body nobody can
    > add to is a body people work around by sending a second email DIMS never
    > sees. What actually went out is what the audit records — including whether
    > a person edited it.

    Press **Send the docket**. Nothing dispatches until it has gone.

13. **Record the dispatch**, with the real date — the truck usually leaves before
    anybody types anything, and the date is editable but never in the future.

    > *Say this:* **that moment started the statutory clock.** 180 days from the
    > day it left Chennai, and it never resets — not when the instrument moves to
    > another customer, not when the demo is extended.

14. **Record the delivery.** Note what has *not* happened: no return-by date has
    been promised yet.

---

## Act 4 — Installed, and the second clock (Requestor, ~3 min)

**Viewing as: Sales — Arjun Pike → Your requests**

15. **Mark the installation complete.** Now — and only now — the demo allowance
    starts and a return-by date appears.

    > *Say this:* days in a truck are not demo days. The allowance measures the
    > demo, so it starts when the instrument is working at the customer. That is
    > why the case clock is always the older of the two, and why nothing in DIMS
    > promises a return-by date before an installation exists.

    Show both clocks side by side on the case. The statutory one has been running
    since Act 3 step 13; the demo one starts today.

    **Aside:** Sales Admin can record the installation too, and the pre-install
    urgency is theirs — a delivered-but-not-installed instrument shows up on
    **Today** as something needing them, not the requestor.

16. **Demo complete.** The de-installation request goes out by itself, to the
    case-log mailbox, copying the requestor. Record the de-installation.

17. **Send it home to Chennai.** Watch two things happen at once:

    - The request goes **FULFILLED**. The requestor's clock stops here.
    - The case stays **OPEN**.

    > *Say this:* this is the most-argued-about screen in the app and it is worth
    > the argument. From this moment the requestor is storing Acme's
    > instrument, not borrowing it — the pickup is Sales Admin's job and the
    > statutory clock has not stopped. Fulfilled is a hand-off of
    > responsibility, not a truck.

    **The good aside.** Go to Sales Admin → **Raise a request** and book that
    same instrument for a different customer. It is still bookable **from where
    it stands** — a return that exists only on paper has not moved the box, and
    the unit at that customer is the nearest one to the next booking in that
    city. Awarding it cancels the pending return, burns the challan number,
    keeps the document as issued, and hands custody back to the holder. Past a
    booked carrier it refuses instead: paper is reversible, a van with a date on
    it is not.

---

## Act 5 — Home, and closed (Sales Admin, ~3 min)

**Viewing as: Sales Admin — Jorja Dornan**

18. Return challan, return docket, return dispatch — the same doors as the way
    out, and the leg's own direction picks the transition.

19. **Dispatch & GRN** → book it in at Chennai. The case closes. Both clocks
    stop, and the statutory one stops for good.

---

## Act 6 — What it looks like from above (~3 min)

Worth showing even in a short demo, because it is the answer to "so what".

20. **Bottlenecks.** Where the days actually go, stage by stage, with who each
    one waits on. Booking→install is the headline; the human stages are split so
    the review decision and the approval decision are separate numbers. Then
    **item utilization**: Days in Use, Days Idle, Days on Road per instrument,
    worst utilisation first. That table is the business case for the whole
    system.

21. **Ageing** — legs against their category, cases against 180 days.

22. **Chase board** — everything needing a person, worst first, with the action
    and the chase history on the row. Nothing green ever appears here.

23. **Mailbox** (admin section — click **ADMIN** in the sidebar to unfold it).
    Every email DIMS composed, addressed and queued, with the body exactly as
    the transport will send it — including the docket you edited in Act 3, with
    your line and your link. Mail credentials come from the environment at
    deploy; until then this is where you prove the words are real.

24. **Audit log** — the whole trail, append-only. Search the challan number.

---

## Sales Admin raising it for somebody else

Worth two minutes if the audience includes the desk, because it is the flow they
will actually live in.

**Viewing as: Sales Admin — Jorja Dornan → Raise a request**

The first question is **"Who is this request for?"**, with no default. Pick
**Someone else**, search DIMS for a colleague, or add one with a name and a
Acme address if the directory has not caught up.

> *Say this:* whoever is named owns the case. They get every reminder, the
> statutory alert, and they are the answer to "who has this instrument" for the
> next six months. It used to be a dropdown three steps in, defaulted to
> *Myself* — so the most consequential field on the form was the one nobody
> looked at. The division follows the person, not the desk: Sales Admin sits in
> neither, and a request raised for a Life Science rep must not reach the
> Clinical Diagnostics approver.

A non-Acme address is refused with the reason, because a case owned outside
the company means statutory reminders going outside the company. Once Entra is
wired in this becomes a people picker over an AD query, and the rows added by
hand are exactly the ones it reconciles.

---

## Moving an instrument on, without it coming back

**Viewing as: Sales Admin — Jorja Dornan → Move an instrument**

25. Pick a released case. The panel shows the new leg's allowance **and** the
    case's remaining statutory days side by side, because a fresh 45-day
    allowance on a case with 20 days of statutory life left looks fine on the leg
    and is a tax problem on the case.

26. Note **Who owns this booking** — defaulted to the current holder, changeable
    to the sales person at the next site.

    > *Say this:* a movement always starts with a booking. This screen raises a
    > real request, attaches the papers and submits it — the only thing in the
    > API that creates a leg takes a request id and refuses anything not
    > approved. No booking, no movement. And a booking has an owner, so the case
    > never quietly transfers to whichever desk typed it.

27. Anything addressed to Chennai is a **return**, not an onward move, and the
    domain refuses it. There is nothing on the screen that can select the
    warehouse.

---

## Questions you will get, and the short answers

**"Can I change the return-by date?"** No. It is computed from the installation
date and the category's allowance, capped at the statutory wall minus the return
buffer. Change the allowance in the category master and every future booking
follows.

**"What if the customer keeps it longer?"** That is an extension against the
category allowance, and it cannot buy statutory time. The case clock is the wall.

**"Who chases?"** DIMS does, on a schedule, and the chase board shows what it
has said and to whom. Every reminder is a row you can read.

**"What if SAP does not have the customer?"** Add them for that booking, marked
not-in-SAP. DIMS is not the system of record for customers or inventory — it
surfaces the master and allows custom values for one request.

**"Where does the e-way bill come from?"** The government portal. DIMS tells you
when one is needed, based on the consignment value against the threshold, and
holds the copy somebody uploads.

**"Is any of this real?"** The numbers are drawn from live gapless series, the
documents are written once and kept as issued with the rates that stood that day,
the audit trail is append-only enforced by triggers, and the emails are composed
and queued. What is not wired is mail transport and sign-in, both of which are
environment configuration.

---

## If you only have five minutes

1. New request → customer → search the catalogue. **The row says where it is and
   how many are free.** (60s)
2. Add two, show **No more free**, show the one-pickup refusal. (60s)
3. Skip to a case mid-flight → **the docket, edited, with a link.** (90s)
4. **The two clocks** on a case, and why the demo one starts at installation.
   (60s)
5. **Bottlenecks** → item utilization. (30s)
