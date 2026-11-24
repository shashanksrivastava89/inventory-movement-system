# The data layer, and why it is still ours

Status: decided, 20-Sep-2026. Supersedes `app/cache.tsx`.

## What was wrong

`app/cache.tsx` is 312 lines and it works, mostly. The problems it had were
four, and they were not the ones you would guess.

**The cold load fetched the two big lists six times each.** Not five, not
seven — six. `CountsProvider` calls `dims.requests()` and `dims.cases()`
directly, bypassing the cache entirely, inside an effect keyed on `written`:
the global cache version, which `bump()` increments at the *start* and at the
*end* of every load. So every screen fetch re-triggered the counts fetch, which
bumped, which re-triggered it. The counts were decoration and they cost more
than the page.

**`useResource`'s effect had no dependency array**, so `load()` ran on every
render of every subscriber. Deduping inside `load` hid it — the work was
cheap and the result was right — but it meant any fetch anywhere re-rendered
every subscriber of everything.

**Keys were written by hand at the call site**, so the same payload lived under
three names: `categories`, `reference:categories` and `categories:${party}`
were the same rows fetched three times, and invalidating one left the others
stale.

**Five screens loaded the whole case list to render one case.** There was no
way to ask for one, so `Case`, `Move`, `OnwardMove`, `Request` and `Approval`
each pulled 46 KB to show a single row of it.

## What we are not doing

**Not adopting TanStack Query.** It is the obvious answer and it is the wrong
one here, for a reason worth writing down: none of the four problems above is a
fetching problem. Three are key management and one is a component doing its own
I/O. A query cache would fix the effect-deps bug and give us retry and
devtools; it would not give us the thing this application actually needs, which
is **entity normalisation** — one `Case` object that the list, the detail
screen and the counts all read, so that recording a dispatch updates the row
behind you without a refetch. We would end up writing `normalise.ts` on top of
it anyway, and then owning both.

The cost of a dependency here is also higher than usual. The SPA ships with two
runtime dependencies, React and React DOM. The bundle is already 424 KB and one
of this pass's targets is to get the entry chunk under 90 KB gzipped.

## What we are doing

Rebuilding the same idea with the four bugs fixed and the keys owned:

```
keys.ts      every key in the application, as typed builders. Nothing
             constructs a key string anywhere else.
store.ts     entries, per-key listeners, load/dedupe/generation counters,
             invalidate(prefixes) — and the entity maps the lists normalise
             into, plus the leg-to-case index.
normalise.ts ingesting a list into the entity maps, merging a detail into
             its entity.
hooks.ts     useResource (deps [key, maxAge], re-runs on that key's
             invalidation only), useCase(id), useLeg(id), useRequest(id),
             useSearchResource (debounced, settles once), useAction.
counts.ts    useCounts(persona), derived from the same items functions the
             pages use. It never fetches.
polling.ts   usePoll(keys, ms) — visible tab only, refresh on focus.
```

Two rules, and the guards in `src/guards/` enforce both:

1. **Nothing fetches outside the store.** A screen calls a hook; a hook calls
   the store; the store calls `dims`. `ratchet.test.ts` counts the `dims.*`
   calls left in `screens/` and they may only go down.
2. **Every key comes from `keys.ts`.** If a payload needs a new key, it is
   added there with its invalidation rule, not improvised at the call site.

## When to change our minds

This decision is worth revisiting, and here is the trigger rather than a
feeling: **if `app/store/` passes roughly 900 lines, or if it needs retry with
backoff, or cursor pagination across screens, adopt TanStack Query for the
fetch layer and keep `normalise.ts` on top of it.** At that point we are
maintaining a query library badly, and the entity layer — the part that is
genuinely ours — survives the swap unchanged.

Recorded here rather than in a ticket, because the person who hits that line
is the person who needs to read this.
