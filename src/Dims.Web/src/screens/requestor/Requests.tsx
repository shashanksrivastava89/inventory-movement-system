/**
 * Your requests: a requester's home (28-Sep-2026, the canvas after Jorja's
 * 25-Sep review).
 *
 * Six tiles -- Action needed, Awaiting approval, Arriving, On demo, Returning,
 * Completed -- each pressed to narrow the list and pressed again to show it
 * all (`?tile=`). Under them a card per booking that reads like an order: when
 * it was asked for, for whom and what for; a headline in the status word, the
 * instrument, one line of facts, and the buttons that are theirs -- each one
 * opening the booking with the right sheet already up. Drafts are a line under
 * the list, never a tile.
 *
 * Their whole vocabulary is Forward and Return. There is no leg status here,
 * no case reference and no challan number. The words come from
 * `domain/stage.ts` and the cards from `domain/requester-home.ts`, with their
 * own tests, so this file holds no list of statuses.
 */

import { useEffect } from 'react'
import { useCases, useCategories, useRequests } from '../../app/cache'
import { deleteDrafts } from '../../app/store/actions'
import { Link, navigate, useRoute } from '../../app/router'
import { paths } from '../../app/routes'
import { useSession } from '../../app/session'
import {
  cardOf,
  hasStatus,
  homeLine,
  homeOrder,
  inTile,
  REQUESTER_TILES,
  requesterStatusChoices,
  tileSentence,
  type RequesterTile,
} from '../../domain/requester-home'
import {
  focusTarget,
  requestorItems,
  requestorSearchText,
  staleDrafts,
  STALE_DRAFT_DAYS,
  type RequestorItem,
} from '../../domain/requestor'
import { choicesOf } from '../../domain/sort'
import { shortDay } from '../../domain/stage'
import { Cta, Grid, JobTiles, LinkButton, Page, PillButton, useSheet, useToast, type GridFilter, type JobTile } from '../../ui'
import { myRequestColumns } from './MyRequestList'
import { OrderCard, rowHrefOf } from './OrderCard'

/** Piles that are endings now, and the tile on All requests each link should land on. */
const MOVED: Readonly<Record<string, string | undefined>> = { done: 'done', refused: undefined }

export function Requests() {
  const session = useSession()
  const sheet = useSheet()
  const toast = useToast()
  const requests = useRequests('mine')
  const cases = useCases('mine')
  const categories = useCategories()

  const rows = requests.data
  const held = cases.data

  const { query, setQuery } = useRoute()
  const focus = query.get('focus') ?? ''
  const kind = query.get('kind')
  const open = query.get('open')
  const typed = query.get('q') ?? ''
  const tile = (REQUESTER_TILES.find((spec) => spec.key === query.get('tile'))?.key ?? null) as RequesterTile | null

  /**
   * A notification and the search box both hand over whatever id their own
   * world works in — a case, a movement. The requester has one address for all
   * of them, so the id is resolved here and the address is corrected in place.
   */
  useEffect(() => {
    if (!focus || !rows || !held) return
    const to = focusTarget({ focus, kind, requests: rows, cases: held })
    if (to) navigate(to, { replace: true })
    else setQuery({ focus: null, kind: null })
  }, [focus, kind, rows, held, setQuery])

  // Done and Not going ahead are All requests' endings; their old links follow them there.
  useEffect(() => {
    if (open && open in MOVED) navigate(paths.allMyRequests({ open: MOVED[open], q: typed || undefined }), { replace: true })
  }, [open, typed])

  const now = new Date()
  const all = requestorItems({
    requests: rows ?? [],
    cases: held ?? [],
    allowances: categories.data ?? [],
    now,
  })
  const loading = requests.loading && cases.loading && !all.length
  const home = all.filter((item) => inTile(item, null))
  const shown = all.filter((item) => inTile(item, tile))
  const drafts = all.filter((item) => item.facts.groups.includes('draft'))
  const forgettable = staleDrafts(drafts)

  const tiles: JobTile[] = REQUESTER_TILES.map((spec) => ({
    key: spec.key,
    count: loading ? '—' : home.filter((item) => inTile(item, spec.key)).length,
    label: spec.label,
    sentence: loading ? '' : tileSentence(spec.key, home, now),
    tone: spec.tone,
  }))
  // Another tile starts from all of its own statuses, as another of the desk's tabs does.
  const pick = (key: string) => setQuery({ tile: tile === key ? null : key, status: null })
  const label = REQUESTER_TILES.find((spec) => spec.key === tile)?.label

  // All your requests' filters, in its order: the status inside the tile, then what for.
  const filters: GridFilter<RequestorItem>[] = [
    {
      key: 'status',
      label: 'Status',
      options: requesterStatusChoices(shown),
      match: (item, value) => hasStatus(item, value),
    },
    {
      key: 'purpose',
      label: 'Purpose',
      options: choicesOf(shown.map((item) => item.purpose)),
      match: (item, value) => item.purpose === value,
    },
  ]

  /**
   * Month-old drafts sat forever, some addressed to the warehouse a submit
   * would refuse. Clearing them one at a time is why nobody did.
   */
  const clearOldDrafts = async () => {
    const yes = await sheet.open<true>({
      eyebrow: 'Drafts',
      title: `Delete ${forgettable.length} untouched ${forgettable.length === 1 ? 'draft' : 'drafts'}?`,
      sub: `Nothing was ever sent, so nobody else has seen them. Anything newer than ${STALE_DRAFT_DAYS} days stays.`,
      actions: [
        { label: 'Keep them', value: null, tone: 'sec' },
        { label: 'Delete them', value: true, tone: 'dark' },
      ],
    })
    if (!yes) return
    const ids = forgettable.map((item) => item.requestId).filter((id): id is string => Boolean(id))
    const n = await deleteDrafts(ids)
    toast.toast(n === ids.length ? `${n} deleted.` : `${n} of ${ids.length} deleted.`)
  }

  return (
    <Page
      head="Your requests"
      sub={loading ? 'Finding your requests.' : homeLine(session.me?.displayName, home)}
      aside={<Cta href={paths.newRequest(1)}>New request</Cta>}
    >
      <JobTiles tiles={tiles} active={tile} onPick={pick} label="Your requests, by where they are" />

      <div className="homecount" role="status">
        <span>{loading ? 'Counting.' : tile ? `${shown.length} · ${label ?? ''}` : `${home.length} ${home.length === 1 ? 'request' : 'requests'} on the go`}</span>
        {tile ? (
          <LinkButton onClick={() => setQuery({ tile: null })}>{`Show all ${home.length}`}</LinkButton>
        ) : null}
      </div>

      {/*
        * The table first, as every grid opens, and the cards its List view a
        * press away; both search and sort (28-Sep-2026: "List and Table in all
        * grids", then "default all grids to table view"). All your requests'
        * table, column for column (29-Sep-2026).
        */}
      <Grid
        name="homeorders"
        label={label ?? 'Your requests'}
        rows={shown}
        columns={myRequestColumns(now)}
        rowKey={(item) => item.key}
        rowHref={(item) => rowHrefOf(item, cardOf(item, now))}
        renderRow={(item) => <OrderCard item={item} card={cardOf(item, now)} />}
        searchText={requestorSearchText}
        searchHint="Request, instrument, customer, city"
        filters={filters}
        order={homeOrder}
        orderLabel="Your steps first, then newest"
        density={false}
        empty={tile ? 'Nothing here right now.' : 'A booking appears here the moment you send one.'}
        noMatch={
          <>
            Nothing here matches that. <Link href={paths.allMyRequests(typed ? { q: typed } : undefined)}>All your requests</Link>{' '}
            has the finished ones too.
          </>
        }
        loading={loading}
      />

      {drafts.length ? (
        <p className="draftline">
          <span>{`${drafts.length} ${drafts.length === 1 ? 'draft' : 'drafts'}`}</span>
          {drafts.slice(0, 3).map((item) => (
            <DraftLink key={item.key} item={item} now={now} />
          ))}
          {forgettable.length ? (
            <PillButton size="sm" kind="soft" onClick={() => void clearOldDrafts()}>
              {`Delete the ${forgettable.length} oldest`}
            </PillButton>
          ) : null}
        </p>
      ) : null}
    </Page>
  )
}

function DraftLink({ item, now }: { item: RequestorItem; now: Date }) {
  return (
    <>
      <span className="ts-sep" aria-hidden="true">
        ·
      </span>
      <Link href={item.href}>{`${item.title}${item.customer ? ` for ${item.customer}` : ''} · started ${shortDay(item.createdAt, now)} · continue`}</Link>
    </>
  )
}
