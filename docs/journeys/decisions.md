# Decisions the owner has taken

[← back to the journeys](README.md)

Settled by Shashank on 20-Sep-2026, after the walk. Recorded here so nobody
re-opens them halfway through the work, and so the reasoning survives the
person who remembers it.

---

### The requestor's "I'm finished" is one act, not two

**Decided:** one sheet, one question. *Finished — where next?* with three
answers: **back to Chennai**, **someone else wants it**, or **let Sales Admin
decide**.

Underneath, the API keeps its two transitions — releasing the instrument and
raising the return are genuinely different events and the audit needs both.
What changes is what the requestor is asked. From their side there was never
more than one decision to make, and splitting it into two was how people ended
up with an instrument sitting in a corner marked "finished" that nobody had
asked for back.

Closes FLOW-3. Affects `Request.tsx` only; no transition changes.

---

### Who may read a case

**Decided:** the owner (the person it is for, and the person who raised it),
plus SALES_ADMIN, SYS_ADMIN, both Finance roles, and **that case's approver**.

Not every signed-in user, which is today's behaviour. The open question in
`docs/questions-for-the-team.md` (Q7) recorded the open default as deliberate;
this supersedes it. Sixty people will have accounts, and a demo booking names a
customer, a contact and a price.

"That case's approver" rather than "all approvers" is the part worth noting:
Feargal can read what he decided on, and cannot read Beauden's division.

A thing that is not yours reads as **not found**, not as *forbidden* — because
"forbidden" confirms the case exists, which is half of what an attacker wanted.
An *action* on somebody else's case is a 403, because by then they are holding
a screen that told them it was theirs.

Closes SEC-1, SEC-2, SEC-3.

---

### The tests get a database; CI waits

**Decided:** build the test database now, write the Playwright suite so it runs
locally, and leave the CI pipeline for later.

There is no CI today, and wiring one is a day's work that can happen any time.
The value is in the suite existing and being runnable, not in the runner. The
workflow file is drafted in `docs/ci.md` so that day is short.

Closes DATA-6. **Done** — `c9e2cee`.

---

### The journey document lives in the repository

**Decided:** markdown under `docs/journeys/`, plus a shareable page rendered
from it for people who do not open the repository.

The repository copy is the source. The page is regenerated when it changes,
never edited on its own — a document that can be edited in two places is a
document that disagrees with itself within a month.

The page: (internal design artifact, not published) It is private until somebody shares it from its own Share menu.
