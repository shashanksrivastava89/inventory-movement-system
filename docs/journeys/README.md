# How people actually use DIMS

For Shashank and Jorja. Written 20-Sep-2026, from a walk through the running
product as each of the people who use it.

This is not a test report. It is the set of moments where somebody would put
the screen down and pick up the phone instead — what they were trying to do,
what DIMS said, and why that was the wrong thing to say. Every line marked
*puts them off* was seen on screen during that walk, not inferred from the code
and not imagined.

The fixes are tracked in [findings.md](findings.md) with ids, and every commit
in this pass names the ids it closes. The look-and-feel work is in
[visual-direction.md](visual-direction.md).

**A shorter version of this document, for reading and commenting on outside the
repository, is at (internal design artifact, not published)** These files are the source; that page is rendered from
them and is regenerated when they change. Edit here, not there.

**What is already good** is worth saying first, because most of it is. The core
loop works end to end — request, review, approve, challan, pickup, docket,
dispatch, arrival, installation, finish, return, and the return challan drawing
itself the moment the last paper lands. A salesperson can raise a booking in
about four minutes. The refusals carry the way out of themselves. Nobody has to
know what a leg status is. The problems below are almost all of one kind: the
product knows the right answer and tells the person something else.

## Severity

| | Meaning |
|---|---|
| **S1** | Blocks the process, or says something untrue that a person would act on |
| **S2** | Costs somebody a question, a phone call or a redo |
| **S3** | Polish — noticed, not blocking |

## The cast

| Who | Real people | Where and when | What they want | The words in their head |
|---|---|---|---|---|
| **Requestor** — field sales, FAS, FSE | Arjun Pike, Constance Condron, 55 more on the matrix | Laptop between customer visits. Phone for the "has it arrived?" moment | Get an instrument to a customer on a date, keep the customer happy, hand it back without paperwork pain | "my demo", "the customer", "when does it reach", "am I done" |
| **Sales Admin** — the desk | Jorja Dornan, Gogan Boylan | Desktop, all day, many cases at once | Clear the queue, and know what is stuck | challan, e-way bill, docket, token, GRN, case |
| **Approver** | Feargal Butala (LSG), Beauden Vasquez (CDG), Ganga Roach (Service), Iain Blevins (delegate) | **A phone, from an email link, in about thirty seconds** | Decide with enough context, and not be surprised later | "who, what, how long, what else has he got out" |
| **Finance — Assets** | Ebony Caffrey, Anandaraj P | Desktop, monthly | Keep the asset register true | asset number, NBV, HSN |
| **Finance — India** | *nobody holds this role yet* | Desktop, quarterly and at audit | Prove every movement out and back inside 180 days | period, series continuity, 180 days |
| **System admin** | Shashank Srivastava | Desktop, rarely | Rules, roles, which screens exist | settings, roles |

And three people who use DIMS without having an account. Every journey that
stalls, stalls at one of them:

| Who | How DIMS reaches them | What they do |
|---|---|---|
| *Warehouse / 3PL* | Murugan, by email only | Picks, packs, hands over the box, receives it back |
| *Field engineer* | Acme service, by email or paper | Installs, de-installs, writes the FSR |
| *Customer contact* | The SPOC at the ship-to, by phone at the gate | Receives the box, signs the challan copy |

DIMS cannot ask any of the three to do anything. It can only ask a Acme
person to ask them — which is why "who has the field service report" is the
single most common reason a return sits still.

## The journeys

| | Journey | Worst thing in it |
|---|---|---|
| [J1](the-happy-path.md) | A booking, from nothing to closed | The primary button is not the next step (S1) |
| [J2](the-other-journeys.md#j2--sales-admin-raises-it-for-somebody-else) | Sales Admin raises it for somebody else | The docket goes to the wrong person, silently (S1) |
| [J3](the-other-journeys.md#j3--nothing-free-or-two-people-want-the-same-unit) | Nothing free, or two people want one unit | A dead end with no explanation, 31 days old (S1) |
| [J4](the-other-journeys.md#j4--turned-down-withdrawn-copied) | Turned down, withdrawn, copied | The reason reaches the requestor only by email (S2) |
| [J5](the-other-journeys.md#j5--onward-move-a-to-b-to-chennai) | Onward move, A to B to Chennai | The owner picker is 55 chips with no search (S1) |
| [J6](the-other-journeys.md#j6--cancel-after-dispatch) | Cancel after dispatch | The requestor is told nothing after asking (S2) |
| [J7](the-other-journeys.md#j7--the-return-that-waits-on-an-engineer) | The return that waits on an engineer | Nobody knows whose job the FSR is (S1) |
| [J8](the-other-journeys.md#j8--the-180-day-wall) | The 180-day wall | A case 51 days over is filed under "near the limit" (S1) |
| [J9](the-other-journeys.md#j9--damaged-lost-written-off) | Damaged, lost, written off | Finance is told, not asked (open question) |
| [J10](the-other-journeys.md#j10--looking-things-up) | Looking things up | Mostly good |
| [J11](the-other-journeys.md#j11--first-contact-and-every-day-after) | First contact, and every day after | 743 unread notices, titles invisible (S1) |
| [J12](the-other-journeys.md#j12--interruptions) | Interruptions | A stray click loses what you typed (S1) |

## What puts people off, across all twelve

These are the patterns. Almost every individual finding is an instance of one
of them, and fixing the pattern is cheaper than fixing the instances.

**1. The screen tells you one thing at a time when it knows four.** The review
page shows four tiles in four different states, and the sentence beside the
disabled button names only the first wall. Jorja clears it, presses again, and
meets the second. He discovers the work sequentially when the page could have
listed it.

**2. The primary button is not the journey's next step.** It is whatever the
API listed first, which is a *stay* action — "Log the installation call" — at
every single stage. On the day a demo is installed, "Send it home" sits next to
it as an equal offer, one mis-click from ending the booking. The big green
button should be the next thing that moves the instrument; everything else
belongs under a quieter heading.

**3. Sentences that are not yet true.** "Sales Admin is arranging the pickup"
when nothing has been arranged. "Your part is done" on a screen still listing
two papers that same person owes. "On its way home" for an instrument nobody
has collected. "Sent with the docket" on a paper attached afterwards. "1 near
the 180-day limit" for a case 51 days past it. Each is a small lie, and
somebody who catches one stops believing the others.

**4. Decisions made silently on somebody's behalf.** The docket falls back to
the requestor's address because the warehouse has no mailbox on file — and
never says so. Pressing Continue on the dates step writes a draft to the
server. The requestor's own papers are ticked into the envelope by default, so
internal documents travel with the box to whoever hands it over.

**5. Facts typed once and never seen again.** The demo date and the back-by
date the requestor types in the wizard appear nowhere afterwards — not on their
own request, not to the reviewer, not to the approver. The plan they made is
invisible to everybody, including them.

**6. Words for machines, where people are reading.** "Acme Life Sciences
India Pvt Ltd — Chennai demo room" three times on one screen, where "Chennai
demo room" would do. "BLUEDART" in the body of a customer-facing email.
"return leg raised" in a search result.

**7. Piles that do not mean what their title says.** Six abandoned drafts sit
in "Needs you" forever. "Coming back" mixes four different kinds of wait under
one heading. "Needs you" should mean the process is waiting on you, not that
you once opened a form and walked away.

**8. No sense of time on the desk.** An approval has waited 30 days and nobody
escalated. A case 51 days past the statutory limit has been chased once, a
month ago. Rows on the shipping queue carry no age at all, so a movement ready
for four days looks exactly like one ready since this morning.

**9. Channels that shout.** 743 unread notices for Jorja, 591 for Arjun. A
notice outlives the case it was about. The same sentence arrives twice, once as
a toast and once as a green panel.

**10. Fragile interaction.** A click outside a form discards everything typed
into it, with no warning. Escape stops working once a PDF has focus. On a phone
— which is where the approver actually works — the queue rows collapse until
the title reads "R…".

## Moments that matter most

If only five things were fixed, these are the five, because they are where
somebody forms their opinion of whether DIMS is worth using:

1. **The customer search**, first screen of the first booking. Two identically
   named rows and a third whose city is "INDIA".
2. **The Pass button's honesty** on the review screen. It is the desk's whole
   job in one control.
3. **The approval on a phone.** Currently unreadable, and it is the only screen
   most approvers will ever see.
4. **"What do I do next" on the desk**, where two parts of the same page
   disagree.
5. **"Am I done?"** for the requestor — today answered with both yes and no on
   one screen.

Four of the five have an S1 against them.

## Open questions for the business

These are decisions the plan needs and cannot make for itself. Four were
settled on 20-Sep-2026 and are recorded in
[decisions.md](decisions.md); the rest are open.

1. **Docket recipient when the warehouse has no mailbox.** Give the demo room a
   `contactEmail`, or accept the fallback to the requestor with the reason
   spelled out in the preview?
2. **Which papers ride the docket by default** — the challan and the desk's own
   papers only (proposed), or the requestor's request papers too?
3. **Escalation ladder.** After 48 hours an approval copies the delegate. After
   how many days does it go further, and to whom? After how many unanswered
   chases does a case escalate? Names, not just numbers.
4. **Field Service: a role or a mailbox?** The FSR blocks most returns and
   today DIMS can only ask the requestor for it.
5. **Blob storage.** Is there an Azure Storage account for UAT and production?
   Without one, every uploaded document sits on an App Service instance disk
   that does not survive a restart.
6. **Notification retention.** Delete a notice when its case closes, auto-read
   after 30 days, or keep everything?
7. **Drafts.** Expire after 30 days, give them their own pile, or both?
8. **The countdown.** Keep hours-minutes-seconds on a 90-day window, or days
   until the last week and then hours?
9. **The end of a breach.** A case past 180 days becomes AT_RISK and Finance
   raises a tax invoice — but nothing in DIMS records that happening, so the
   case never reaches CONVERTED_TO_SALE and the unit never leaves the register.
10. **Answerability after an onward move.** The reminders keep going to the
    first requestor. Should they follow the instrument to its new holder?
