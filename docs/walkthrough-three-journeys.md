# Three journeys — the walkthrough for Jorja

Two instruments out, one coming home to Chennai. About 25 minutes.

Written against the **seeded local/UAT data as it stands**, so the case
references below are real and you can open them cold. Two of the three
journeys consume the case they use — §4 names the spares, and says what to do
if you want to rehearse first.

> **Check which database you are on before you follow this.** These
> references come from the long-lived local and UAT data. A database built by
> `npm run seed:scenarios` numbers its cases from CASE-2026-0001, so the same
> references point at different instruments there — CASE-2026-0013 is a
> GelImager MP on its way *to* Arjun here, and a PALLET RACKING R163 on its way *back*
> to Chennai there. For a scenario database, use
> [docs/scenarios.md](scenarios.md), which is generated with it and names one
> case for every stage of a booking.
>
> Re-pointing this walkthrough at scenario references is planned; until then,
> the two lists are not interchangeable.

Everything is done as a persona from the switcher, bottom-left: **Sales — Arjun
Pike** (requestor), **Sales Admin — Jorja Dornan**, **Approver, LSG — Feargal
Sharma**. There is also **See everything**, which opens every screen including
the ones Settings can hide — useful if a question sends you somewhere the
sidebar does not go.

The point of the order below: the first journey shows how a booking is *born*,
the second shows what the person who asked for it does, and the third shows
the part that was hardest to find before — getting it back.

---

## 1. A booking, from nothing to on the road (~12 min)

**Arjun Pike → Raise a request**

One question per screen, and the step you are on is the only thing on it.

1. **Who is this request for?** — Myself. (As Jorja, this step also offers
   *Someone else*, and the case then belongs to the person named, not to the
   desk that typed it.)
2. **Where is it going?** — type `TATA MEMORIAL`, pick the Mumbai row. The
   address, pin code, state and GSTIN fill from the SAP master; the green chip
   says **From SAP**. The yellow one says **No name at the gate** — nobody has
   been named for the courier to ask for. That is a warning, not a block.
3. **What do you need?** — type `GELIMAGER GO`. Each row shows how many are free
   and where they stand. Add one. Note it says **Chennai · warehouse**: a
   booking collects from one place, and adding a second instrument from
   somewhere else is refused with the reason.
4. **What is it for?** — *Sales — Evaluation*, division **LSG**. Three things
   appear: the allowance (90 days from installation), who approves it, and
   **the papers this purpose needs, each with its own Attach button**. Attach
   one here if you have a file — it waits until there is a draft to hang it on.
5. **When?** — a demo date and a back-by date. The line underneath does the
   arithmetic against the category's allowance as you type.

   Pressing **Continue** here is what creates the draft: the toast names it
   (`Saved as REQ-2026-…`) and says nobody sees it until you send it.
6. **Attach the papers** — anything attached at step 4 is already ticked.
7. **This is what Sales Admin reads** — the request exactly as it will appear
   to Jorja. This *is* the review step. **Submit request**.

**Switch to Jorja Dornan → Today**

The count on *To check* goes up. Open the row.

8. **The review.** Four tiles, one open at a time:
   - **Papers** — *opening* a paper is the acknowledgement. There is nothing to
     tick, and the server records who opened what. The pass is refused until
     every paper has been opened.
   - **Units** — which unit is bound, and **who else asked for it**. Passing
     awards it, and the competing claim is struck by name.
   - **Rates** — HSN and GST per line, prefilled from the master. Change one
     and it demands a reason, which lands on the audit trail.
   - **Pickup** — boxes, weight, air or road, and who the courier asks for.
     This never blocks; it prints on the challan.

   The green button names the approver: **Pass — send to Feargal Butala**. While
   anything is outstanding it is greyed with the server's own sentence beside
   it — not a tooltip, not hidden.

**Switch to Feargal Butala → Waiting on you**

9. **Approve.** Read the chips first: the category's allowance, the 180-day GST
   position, and how many cases this requestor already has open. The toast
   names the challan: **approving draws it in the same act**, and draws nothing
   else — the carrier booking and the e-way bill happen outside DIMS.

**Back to Jorja → Today → To ship**

10. **The movement page.** The route across the top says where it has got to.
    **Next** is the one green button and everything below it is what that
    button needs:
    - *Record the pickup booking* — the sheet draws the Blue Dart pickup
      request for you to send, then takes back the booking token.
    - *Send the docket* — previews the actual email, with a tick per paper.
      **Nothing dispatches until the docket has gone**, because a courier
      arriving at a warehouse that never heard of the pickup is the thing this
      prevents.
    - *Record the dispatch* — the real date it left. **This starts the 180-day
      GST clock**, from the date you give, not from today.

---

## 2. It arrives, and the second clock starts (~4 min)

Use **CASE-2026-0013** — GELIMAGER MP, already on the road to Arjun.

**Arjun Pike → Your requests**

The row says *on its way — confirm when it arrives*. Open it.

1. The **FORWARD** rail shows every stop and its date. Press any stop to see
   what it knows.
2. **Confirm it arrived.** The date cannot be before the dispatch.
3. **Record the installation.** This is the moment the demo clock opens — and
   only this. Until now the request said "window starts at installation"
   rather than a date that would move. The toast gives the back-by date.
4. Both clocks are now on the case: the **demo** allowance, and the **GST
   limit** counting from the first dispatch. They are always drawn together,
   because a single bar gets read as whichever one the reader expected.

Worth saying out loud here: the requestor never sees a leg status, a challan
number or a case reference. Their whole vocabulary is Forward and Return.

---

## 3. Home to the Chennai demo room (~8 min)

Use **CASE-2026-0176** — GELIMAGER GO, at Panjab University, return already
raised, **one paper still missing**. This is the journey that used to dead-end.

**Jorja Dornan → Today → Coming back** (or open the case directly)

1. The movement page opens on **No challan yet**. The green button is not
   "Draw the return challan" — it is **Attach the field service report for the
   de-installation**, because that is the thing standing in the way. *Draw the
   return challan* sits next to it, greyed, with the server's own sentence
   saying why.

   This is the fix worth pausing on. It used to read *"Try to draw the
   challan"*, and pressing it told you what was wrong only after it failed.

2. **Attach the report.** Drop it on the card, or click. The moment the last
   required paper lands, **the return challan draws itself** — the heading
   flips from *No challan yet* to the RET number and the rail advances. The
   toast says so.

3. From there it is the same desk as the forward trip: **pickup booking →
   docket → dispatch**.

4. **Record the GRN** when it lands at Chennai — reference, condition, and the
   option to block the unit if it came back damaged.

5. **Close the case.** The GST clock stops at the GRN, not at the close.

If a paper was attached in error, each one has **Remove** — until the docket
has gone. After that the list is the record of what was sent, and the answer
is a corrected copy instead. The API refuses it either way, so the screen and
the server agree.

---

## 4. Before you run it live

**These journeys consume their cases.** Journeys 2 and 3 move real seeded data
and cannot be undone from the UI. Rehearse on the spares, and keep the ones
above for the call:

| For | Use on the call | Spares to rehearse on |
|---|---|---|
| Journey 2 (arrive + install) | CASE-2026-0013 | CASE-2026-0016, CASE-2026-0001 *(both already delivered — start at step 3)* |
| Journey 3 (return home) | CASE-2026-0176 | CASE-2026-0020, CASE-2026-0019 *(2 papers missing each)* |
| Journey 3, short version | — | CASE-2026-0052, CASE-2026-0005, CASE-2026-0003 *(no papers missing — the challan is already drawable, so it skips the best bit)* |

Journey 1 costs nothing to rehearse: it creates its own request, and a draft
can be deleted from the wizard.

There is one request already sitting in **To check** (REQ-2026-00033, from
Arjun) and one waiting on Feargal (REQ-2026-00110) if you would rather start at
the review or the approval than build one.

---

## 5. Two questions that will come up

**"Where is the Chennai demo room's own address set?"**
**Master data → Our locations → Acme Life Sciences India Pvt Ltd — Chennai
demo room → Change.** (Master data opens on the demo inventory now; *Our
locations* is the fifth tab.) Street, city, pin, GSTIN, the contact and the Blue Dart
customer code. These print as the **issuer block on every challan** and as the
pickup contact on the carrier form, so it is worth getting right before the
first real dispatch. Sales Admin or Sys Admin can edit it and the change is
audited. It is also the only location flagged as the origin warehouse, which
is what makes a booking addressed to it a *return* rather than a forward
movement.

**"What if something is refused?"**
Every refusal carries the way out of it: the server's own sentence, and a
button that does the thing it names. "It is still installed at the customer"
carries *Record the de-installation*; "…has not arrived yet" carries *Confirm
it arrived*; a stale screen carries *Refresh*; a dropped connection says so in
plain words and offers *Try again*. Nobody should ever have to work out what
to do next from an error.
