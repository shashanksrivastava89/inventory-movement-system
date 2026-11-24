# How to write a screen

The rebuild exists because the screens it replaced explained themselves. Nine
times in one walkthrough the Sales Admin who will run this system asked where
to go next; the answer was always somewhere on the page, in a paragraph. These
rules are what stops that coming back, and `src/guards/copy.test.ts` enforces
the ones a test can.

1. **One file under `screens/<persona>/`**, a default-ish named export,
   registered in `App.tsx` by `RouteName`. Nothing else imports it.

2. **Read the address, not React state**, for anything a reload should keep:
   `useParam()` for the path, `useRoute().setQuery()` for a search, a filter
   and a sort. Back should leave the page, not undo a click.

3. **Data through `app/cache.tsx`** — `useCases`, `useRequests`,
   `useCaseActions`, `useResource`. Mutations through `useAction`, which names
   what it invalidates. A refusal comes back as `refusal` and renders as
   `<FieldMsg kind="block">{refusal.message}</FieldMsg>` beside the control that
   caused it. Nothing else in the app writes error copy.

4. **A landing is tiles over a list.** `<Page head=… aside={New request}>`,
   then `<Buckets>` -- one tile per pile, the status filter (`?open=`, or the
   list's own word) -- then `<Grid name=… renderRow=…>` (`ui/Grid.tsx`): a
   search, a select per filter (the one the tiles press is `hidden`; the first
   one drawn is the sub-status of the pressed tile, cleared when another is
   pressed), a count, and the rows as **List** (a `<Row>` per thing, the
   default, in the screen's own order, said in words -- there is no order to
   pick) or **Table** (Sample Ordering's, headers that sort), the viewer's
   choice unless the screen fixes one (`views`). Keep the tiles to four or
   five: the finished piles belong on a record screen of their own, as the
   desk's and the requester's All requests are. Every
   choice is in the address (`?q=`, a key per filter, `?by=`, a `prefix` when a
   page has two lists). Fifty rows at a time; the next fifty arrive on scroll
   (`MoreRows`; `useWindow` for a list that is not a grid). Table widths are the
   preset's in CSS (`.dgrid.<name>`), never a prop. A row's destination depends
   on its state, and it carries identity (reference · place · person) and
   exactly one `<OneThing>` chip -- the next act, printed on the row. The
   screen's own order puts the viewer's work first, then whatever moved last.
   A list inside a look-up screen gets the same tools: its own search and
   filters, not the page's. Two landings differ, both from the canvas after
   the 25-Sep review: the desk's Active requests has journey tabs
   (`<JobTiles>`, one always open) over a table filtered by Status, and a
   requester's home has six tiles over a card per booking (`OrderCard`) whose
   buttons open the booking with its sheet up (`?do=`). A status word or a
   tone on either comes from `domain/stage.ts`, never from the screen.

5. **One `<Cta>` or `<NextStep>` per page.** When it cannot be pressed it is
   rendered greyed with the reason as text beside it. The reason is
   `LegAction.blockedReason` or `ApiError.message`, **verbatim** — never
   hidden, never a tooltip, never reworded.

6. **What can be done comes from the server.** `GET /cases/:id/actions` decides;
   a screen never writes a list of statuses. Where a mapping is genuinely
   needed it goes in `src/domain/` with its own `*.test.ts`, which is also the
   only place a status literal may appear more than twice.

7. **Irreversible acts go through `useSheet()`** — an eyebrow, the question, one
   consequence line, two verbs. Never OK/Cancel, never Yes/No as a label.

8. **The clocks, together**: `<ClockTable rows={clockRows(...)} />` on a case or a
   booking, `<ClockMini>` in a table cell (`ui/Journey.tsx`), and `<Clocks
   {...clocksOf(...)} />` where the Chase board and Inventory still draw them --
   the promise, the purpose's allowance and the GST limit, never one of them
   alone. The journey is `<JourneyHead>`'s stepper (`journeyStops`) to read, and
   `<Rail nodes={railForLeg(...)} />` where a stop is pressed -- the desk's stops,
   with the rollback. Neither has a single-clock or alternative-journey variant,
   on purpose.

9. **No helper paragraph, no explaining subtitle, no tooltip as documentation.**
   A string a person reads is under 90 characters. An empty state is one
   sentence saying what would put something there. The one exception is a
   quoted document — a composed mail, a challan — inside `<pre className="draft">`,
   which is evidence rather than copy. **A wrong field is quiet**: its border
   turns red and one short line sits under it (`FieldNote`), no box and no
   icon; an empty required field speaks once it is left, a malformed value as
   it is typed. What is still missing across a form is counted on the verb
   ("2 things left · Say what it is for."), naming the first, so a second
   fault is never a surprise after the first is fixed.

10. **Styling is CSS, in tokens.** Sample Ordering's geometry in DIMS's navy
    (`styles/app.css`, `chrome.css`): a navy bar, cards at radius 16, controls
    at 8, `.opt` for a choice, `.state` for a state (filled, with a glyph and
    the word), `.tag` for a fact (unfilled). Every colour is a token, because
    the dark theme redefines the tokens and nothing else: a literal `#FFF` is a
    white slab in the dark. `style={{}}` is for measured widths only, and the
    ratchet counts it down. A row or a tile that does nothing must not look
    pressable -- give a `Row` a link or an act, or it is drawn still.

11. **Check it.** At 1440 and at 375, light and dark, in the in-app browser:
    the console empty, no horizontal scroll, and `npm run typecheck && npm run
    lint && npm test && npm run build` green before the screen replaces
    anything.

## Known gaps in `ui/`

Named by more than one person who built a screen against it, and worth closing
before the next batch:

- `Page` has no eyebrow slot, so every deep screen composes `.pane` +
  `<Eyebrow>` + `<H1>` + `<Sub>` by hand.
- `<Row>` renders the whole row as one link or button, so it cannot hold a
  trailing control. Three screens hand-roll the `.flag` grid instead.
- `<Rail>` has no dimmed mode for a journey that ended in a refusal.
- `<MissingPapers>` takes no per-row state text.
