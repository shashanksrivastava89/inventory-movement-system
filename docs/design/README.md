# The design pack

What to hand Claude Design, with the codebase, for the round that follows
Jorja's 25-Sep-2026 review. Two documents, in this order:

1. **[information-schema.md](information-schema.md)** — the vocabulary. Where a
   booking is, whose move it is, what the move is, and by when — said once, in
   one table, with the words every screen, mail and file must use for each
   stage. It also inventories the nine vocabularies the product uses today for
   the same journey, and the touchpoints each person is asked for today
   against what they could be.
2. **[improvement-brief.md](improvement-brief.md)** — the brief. What to
   change on each screen so that the schema is what a person sees: the desk's
   home organised by the desk's jobs, one worksheet per shipment instead of a
   sheet per step, a to-do list for the requester, reminders that carry the
   answer, and the rules that keep every screen saying the same word.

Read them with:

- `CLAUDE.md` at the root — what the product is and the rules it already keeps.
- `src/Dims.Web/src/screens/README.md` — how a screen is written.
- `docs/journeys/README.md` — the 20-Sep walk through the product as each
  person who uses it, and the patterns that put people off.
- `docs/scenarios.md` — one seeded case resting at every stop, so any screen
  can be opened with something true on it.

The source of the words is the business's own workflow sheet ("Demo Workflow
Chart & Journey", 25-Sep-2026) and Jorja's review with Shashank the same day.
The repository copy is the source; anything rendered from it is regenerated,
never edited on its own.

## What came back (25-Sep-2026)

The round's canvas, in Claude Design: <(internal design artifact, not published)>
— every item of the brief's §5 at 1440 and 375, light and dark: the desk's home
with each job tab pressed (`Main`, `DeskHome-*`), the shipment worksheet at its
three moments plus *It has already gone* and the return (`Worksheet-*`), the case
page at D3 and Cases as the record, the requester's home and booking at C2 and
D3 with the catch-up sheet open, the two reminder mails, the kit (brief §4, minus
the AI seam's *Proposal*, left out on purpose) and the copy deck. Every stage
word on it is the schema's §4.4 table, keyed; the tokens are `styles/app.css`'s.
