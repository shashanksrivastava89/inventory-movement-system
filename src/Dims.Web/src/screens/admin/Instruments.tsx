/**
 * The register, unit by unit.
 *
 * What this replaces was a ten-column table with a search box and eight
 * equally weighted status filters, and the first thing it said about a unit
 * standing on a shelf was an empty clock and a movement value. Neither is a
 * question anybody has: the value belongs on the review's rates tile, where
 * it decides the tax, and a unit that has not moved has no clocks to show.
 *
 * So: three answers instead of eight, one row per unit, and clocks only where
 * there is something ticking. Where a unit is comes from `placeOfUnit`, which
 * is the one place custody collapses onto somewhere a person can point at.
 *
 * A grid since 28-Sep-2026, List and Table like every other: every unit is
 * loaded once and searched where it is, fifty drawn at a time. It asked the
 * server again at every pause in the typing and was given the first 200 by
 * name, so 170 of UAT's 370 units could only be found by already knowing them.
 */

import { useEffect, useState } from 'react'
import { dims, type AssetRow } from '../../api/client'
import { useAction, useResource } from '../../app/cache'
import { KEYS } from '../../app/store/keys'
import { useRoute } from '../../app/router'
import { paths, routeByName } from '../../app/routes'
import { useSession } from '../../app/session'
import {
  blockWords,
  groupOfUnit,
  hasClocks,
  lensCount,
  readLens,
  registerHeading,
  registerOfRows,
  registerSub,
  unitIdentity,
  unitsInLens,
  whereOfUnit,
  type UnitLens,
} from '../../domain/instruments'
import { choicesOf } from '../../domain/sort'
import { placeOfUnit } from '../../domain/place'
import {
  Chips,
  Field,
  FieldMsg,
  FORM,
  Grid,
  Ident,
  Input,
  Page,
  PillButton,
  Row,
  Status,
  Tag,
  Token,
  Clocks,
  useSheet,
  useToast,
  type GridColumn,
  type GridFilter,
  type SheetCtl,
} from '../../ui'
import { unitLabel, unitNumberWord } from '../../domain/unit-label'

const LENSES: readonly { value: UnitLens; label: string }[] = [
  { value: 'out', label: 'Out' },
  { value: 'shelf', label: 'On the shelf' },
  { value: 'blocked', label: 'Out of action' },
  { value: 'all', label: 'All' },
]

interface Reason {
  readonly code: string
  readonly label: string
}

/** What the sheet is holding: a reason when blocking, a note either way. */
interface Answer {
  readonly code: string | null
  readonly note: string
}

type Change =
  | { readonly kind: 'block'; readonly code: string; readonly note: string }
  | { readonly kind: 'unblock'; readonly note: string }

export function Instruments() {
  const route = useRoute()
  const session = useSession()
  const sheet = useSheet()
  const toast = useToast()

  const lens = readLens(route.query.get('status'))

  // Every unit, once: the grid searches what it holds rather than asking again per pause in the typing,
  // and the heading and every lens are counted from these same rows (29-Sep-2026: "28 out" over 27).
  const assets = useResource(KEYS.assets(''), () => dims.assets({}), { maxAge: 30_000 })
  const reasons = useResource('reasons:block', () => dims.reasonCodes('BLOCK'), { maxAge: 600_000 })

  const [refusedOn, setRefusedOn] = useState<string | null>(null)

  const change = useAction(
    async (id: string, next: Change): Promise<'done'> => {
      if (next.kind === 'block') await dims.blockAsset(id, next.code, next.note || undefined)
      else await dims.unblockAsset(id, next.note || undefined)
      return 'done'
    },
    { invalidate: ['assets', 'fleet', 'whereabouts', 'master:'] },
  )

  const reasonList: readonly Reason[] = reasons.data ?? []
  const all = assets.data?.rows ?? []
  const count = assets.data ? registerOfRows(all) : null
  const rows = unitsInLens(all, lens)
  const mayChange = session.can('SALES_ADMIN') || session.can('SYS_ADMIN')
  const mayOpenCase = routeByName('case').personas.includes(session.persona)

  const nameOf = (row: AssetRow) => unitLabel(row)

  const askBlock = async (row: AssetRow) => {
    const answer = await sheet.open<Answer>({
      eyebrow: 'Block this unit',
      title: `Block ${nameOf(row)}?`,
      sub: 'It cannot be booked until you unblock it.',
      body: (ctl) => <BlockBody ctl={ctl} reasons={reasonList} />,
      actions: [
        { label: 'Keep it available', value: null, tone: 'sec' },
        { label: 'Block it', value: FORM, tone: 'primary' },
      ],
      validate: (value) => (value?.code ? null : 'Pick a reason first.'),
    })
    if (!answer?.code) return
    setRefusedOn(row.id)
    const done = await change.run(row.id, { kind: 'block', code: answer.code, note: answer.note })
    if (done !== 'done') return
    setRefusedOn(null)
    const label = reasonList.find((one) => one.code === answer.code)?.label ?? answer.code
    toast.toast(`${nameOf(row)} blocked — ${label}.`)
  }

  const askUnblock = async (row: AssetRow) => {
    const answer = await sheet.open<Answer>({
      eyebrow: 'Unblock it',
      title: `Unblock ${nameOf(row)}?`,
      sub: 'It can be booked again straight away.',
      body: (ctl) => <NoteBody ctl={ctl} />,
      actions: [
        { label: 'Keep it blocked', value: null, tone: 'sec' },
        { label: 'Unblock it', value: FORM, tone: 'primary' },
      ],
    })
    if (!answer) return
    setRefusedOn(row.id)
    const done = await change.run(row.id, { kind: 'unblock', note: answer.note })
    if (done !== 'done') return
    setRefusedOn(null)
    toast.toast(`${nameOf(row)} is on the shelf again.`)
  }

  /** The row's parts, drawn the same way in the list and read the same way in the table. */
  const partsOf = (row: AssetRow) => {
    const group = groupOfUnit(row.status)
    const place = placeOfUnit(row.status)
    const why = blockWords(row, reasonList)
    const act = mayChange && group === 'shelf' ? askBlock : mayChange && group === 'blocked' ? askUnblock : null
    return {
      place,
      // A unit being packed names where its booking is going, not the shelf it stands on.
      where: whereOfUnit(row),
      why,
      act,
      verb: group === 'shelf' ? 'Block this unit' : 'Unblock it',
      href: row.caseId && mayOpenCase ? paths.case(row.caseId) : null,
      clocks: hasClocks(row) ? (
        <Clocks
          compact
          demo={{ used: row.legDays, limit: row.legMaxDurationDays }}
          statutory={{ used: row.caseDays, limit: row.caseLimitDays }}
        />
      ) : null,
    }
  }

  const columns: readonly GridColumn<AssetRow>[] = [
    {
      key: 'unit',
      label: 'Unit',
      sortValue: (row) => row.description,
      sortWords: ['A to Z', 'Z to A'],
      render: (row) => (
        <>
          <span className="gmain">{row.description}</span>
          <span className="sub">{unitIdentity(row)}</span>
        </>
      ),
    },
    /*
     * What kind of thing it is, in the register's own words (29-Sep-2026: "add
     * category - Accessory/ Instrument column with sort").
     */
    {
      key: 'category',
      label: 'Category',
      sortValue: (row) => row.category,
      sortWords: ['A to Z', 'Z to A'],
      render: (row) => <span className="when">{row.category}</span>,
    },
    {
      key: 'where',
      label: 'Where it is',
      sortValue: (row) => groupOfUnit(row.status),
      render: (row) => {
        const { place, where } = partsOf(row)
        return (
          <>
            <Status place={place} />
            {where.city ? (
              <span className="sub">
                <Ident where={where.city} role={where.role}>
                  {null}
                </Ident>
              </span>
            ) : null}
          </>
        )
      },
    },
    {
      key: 'case',
      label: 'Case',
      minor: true,
      sortValue: (row) => row.caseRef,
      render: (row) => {
        const { why } = partsOf(row)
        return (
          <>
            <span className="gmain">{row.caseRef ?? '—'}</span>
            {why ? <span className="sub">{why}</span> : null}
          </>
        )
      },
    },
    {
      key: 'clocks',
      label: 'Clocks',
      sortValue: (row) => row.caseDays,
      sortWords: ['Least time out first', 'Longest out first'],
      render: (row) => partsOf(row).clocks ?? <span className="sub">nothing ticking</span>,
    },
    {
      key: 'act',
      label: '',
      render: (row) => {
        const { act, verb } = partsOf(row)
        return act ? (
          <PillButton size="sm" kind="outline" onClick={() => void act(row)}>
            {verb}
          </PillButton>
        ) : null
      },
    },
  ]

  const filters: GridFilter<AssetRow>[] = [
    {
      key: 'category',
      label: 'Category',
      options: choicesOf(all.map((row) => row.category)),
      match: (row, value) => row.category === value,
    },
  ]

  return (
    <Page head={registerHeading(count)} sub={registerSub(count, assets.loading)}>
      {change.refusal && refusedOn ? <FieldMsg kind="block" error={change.refusal} /> : null}
      <Grid
        name="register"
        label="The register"
        rows={rows}
        columns={columns}
        rowKey={(row) => row.id}
        rowHref={(row) => partsOf(row).href}
        renderRow={(row) => {
          const { place, where, why, act, verb, href, clocks } = partsOf(row)
          const shown = {
            lead: <Token place={place} />,
            title: row.description,
            identity: (
              <Ident where={where.city} role={where.role}>
                {unitIdentity(row)}
              </Ident>
            ),
            aside: null,
            chips: (
              <>
                <Status place={place} />
                {row.caseRef ? (
                  <Tag tone="blue" icon="doc">
                    {row.caseRef}
                  </Tag>
                ) : null}
                {why ? (
                  <Tag tone="red" icon="bang">
                    {why}
                  </Tag>
                ) : null}
              </>
            ),
          }
          return act ? (
            <Row {...shown} onClick={() => void act(row)} progress={<span className="linkbtn quiet">{verb}</span>} />
          ) : (
            <Row {...shown} href={href ?? undefined} progress={clocks} />
          )
        }}
        searchText={(row) =>
          // DIMS's own number for every unit, serial or not: Bottlenecks links a unit by it. And the
          // city a packed unit is going to, which its row names.
          [row.description, unitLabel(row), unitNumberWord(row.unitNumber), row.catalogueNumber, row.assetNumber, row.city, row.goingTo, row.location, row.caseRef]
            .filter(Boolean)
            .join(' ')
        }
        searchHint="Serial, catalogue number or name"
        filters={filters}
        order={(a, b) => a.description.localeCompare(b.description)}
        orderLabel="By name"
        empty="Nothing here. The register comes from the asset import on Master data."
        loading={assets.loading && !assets.data}
        lead={
          <Chips
            // Each lens says how many it holds, from the count the heading says.
            options={LENSES.map((one) => ({ value: one.value, label: count ? `${one.label} · ${lensCount(count, one.value)}` : one.label }))}
            value={lens}
            onPick={(value) => route.setQuery({ status: value && value !== 'out' ? value : null })}
            small
          />
        }
      />
    </Page>
  )
}

/** The reason a unit is taken off the shelf, and anything worth adding. */
function BlockBody({ ctl, reasons }: { ctl: SheetCtl<Answer>; reasons: readonly Reason[] }) {
  const [code, setCode] = useState<string | null>(null)
  const [note, setNote] = useState('')

  useEffect(() => {
    ctl.set({ code, note })
  }, [ctl, code, note])

  return (
    <>
      <Chips
        options={reasons.map((one) => ({ value: one.code, label: one.label }))}
        value={code}
        onPick={setCode}
        small
      />
      <div className="mt-14">
        <Field label="Note" optional>
          <Input value={note} onChange={setNote} placeholder="What is wrong with it" />
        </Field>
      </div>
    </>
  )
}

function NoteBody({ ctl }: { ctl: SheetCtl<Answer> }) {
  const [note, setNote] = useState('')

  useEffect(() => {
    ctl.set({ code: null, note })
  }, [ctl, note])

  return (
    <Field label="Note" optional>
      <Input value={note} onChange={setNote} placeholder="What was done to it" autoFocus />
    </Field>
  )
}
