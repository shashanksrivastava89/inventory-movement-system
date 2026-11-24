# Looking more finished, without costing anything

[← back to the journeys](README.md)

The brief was "a bit more professional, without compromising performance".
Everything below adds nothing to the page weight except two font files, which
are cached for a year and replace two requests to a CDN.

## What already works, and must not be touched

- **The green L.** It is how somebody knows which Acme system they are in.
- **One primary action per page.** The whole product is built on it and it is
  the reason the desk screens read as well as they do.
- **Tone means state, never place.** Green settled, blue moving, yellow needs a
  person, red blocked, grey inert. A chip's colour tells you the situation
  without reading it.
- **The serif for what the product says, Inter for the machinery.** Headings
  and sentences in one voice, numbers and labels in another.
- **Cards on a neutral ground.** Nothing floats, nothing is decorated.

## What reads as unfinished, in order of visible payoff

**1. Names, not legal entities.** "Acme Life Sciences India Pvt Ltd — Chennai
demo room" is fifty characters and it appears three times on a single wizard
step, twice in one movement sub-line, and under two stops on the rail. It
should be **"Chennai demo room"** everywhere a place is spoken of; the legal
name belongs on the challan, which is where it is legally required. This is the
single largest visual improvement available and it is a data change, not a
design one.

**2. One fact, once.** A screen states a date, a count or a name a single time.
The chips row exists for facts that are not already in the heading or the
sub-line. Today the request page shows "back by 19-Dec-2026" three times in the
first screenful.

**3. Rows that breathe at every width.** Below 600px the row stacks — title,
then identity, then chips — instead of keeping desktop columns and squeezing
the text to nothing. The identity line gets two lines by design rather than
truncating a fact to its first letter. This is the phone approver's entire
experience.

**4. The rail as milestones, not as a status readout.** A tick for each stamped
event with its date beneath, a hollow ring on the **next** stop labelled with
who it is waiting on, and short place names. Never wraps at 1440px — eight
stops at 96px each fits. Nothing is ever "happening now"; either it has
happened or it is next.

**5. Header hierarchy.** Page title on the left and winning. Search centred and
bounded to about 420px instead of taking whatever is left. Bell and identity on
the right. On a phone the title wins outright and search collapses to an icon —
at the moment "‹ Waiting on you" and "D…" fight over the space the search box
did not use.

**6. A locked type scale.** Display 28/34 for the page title, 20 for a sheet
title, 15–16 for body, 13 for identity lines, 11.5 for eyebrows. Tabular
numerals on every number so columns of figures line up. No 19px monospace
stranded inside a 28px heading.

**7. Cards with a purpose.** An eyebrow and content. A card never holds a
single line of text — if that is all there is, it is a line, not a card. An
empty card says what would fill it.

**8. Self-hosted fonts.** Two variable woff2 files, `font-display: swap`,
preloaded. Identical to what is on screen today, minus two CDN requests and
minus the fallback to Georgia on a network that blocks Google.

**9. One icon set, audited.** One stroke weight. One size per context — 13 in a
chip, 15 in a field, 17 in the bar. `aria-hidden` on every one of them, because
none of them carries meaning the text does not. Never two icons in a row.

**10. Toasts that earn their place.** One per action, four seconds, and never
the same sentence as something already on the page. A toast says what happened;
the page says what is next. Errors announced assertively, so a screen reader
interrupts rather than waits.

## The one thing this does not attempt

The product's visual language is already decided and shared with the AFE
Workbench — `.cta`, `.pillbtn`, `.chip`, `.tag`, `.reveal`, `.bucket`,
`.lrow`, `.rail`, `.sheet`, `.stepper`, `.tile`, `.field-msg` mean the same
thing in both applications. Nothing above changes any of those meanings. This
is tightening, not redesigning: a reader who knows one screen should not have
to relearn the next.
