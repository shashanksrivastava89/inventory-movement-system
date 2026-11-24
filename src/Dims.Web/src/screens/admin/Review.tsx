/**
 * One booking, judged.
 *
 * The product owner wrote "I am scared?" across the screen this replaces, and
 * they were right to: passing a review awards the units and sends a request to
 * an approver whose approval draws a statutory document in the same breath.
 * A screen that does that has to be calm and it has to be honest.
 *
 * Calm is four tiles, one open at a time, each a question with a number:
 * papers, units, rates, pickup. Nothing is asked twice and nothing is
 * explained. Honest is the footer: one green button, off until every tile is
 * green, with the reason beside it in the server's own words — the sentence
 * the API would have answered with had the button been pressed anyway.
 *
 * Two changes of substance from the screen this replaces:
 *
 *  - **Opening a paper is the acknowledgement.** There was a "Mark as read"
 *    checkbox beside a link, which meant the honest reviewer ticked twenty
 *    boxes and the hurried one ticked them without opening anything. Now the
 *    link is the tick: following it is what puts the attachment in
 *    `validatedDocumentIds`.
 *  - **The papers tile shows what is left to read**, not the papers — those
 *    are in the request card, where the record belongs. The tile is the work.
 *
 * What can be decided here comes from the request's own stance: a booking with
 * an approver is read-only with one way out, and a booking that already has a
 * case is not a booking any more and the case page takes over.
 */

import { useEffect, useRef, useState } from 'react'
import type { IconName } from '../../ui/Icon'
import { dims, type AvailabilityUnit, type RequestDetail, type ReviewPanel } from '../../api/client'
import { useAction, useResource } from '../../app/cache'
import { attachPaper, cloneRequest, removePaper, sendBackFromDesk } from '../../app/store/actions'
import { ApprovalChain } from '../../ui/Chain'
import { navigate, useParam } from '../../app/router'
import { paths } from '../../app/routes'
import {
  NO_PICKUP,
  NO_RATE,
  REJECT_NEEDS_REASON,
  SAY_WHY,
  caseRedirect,
  effectiveRate,
  eyebrowOf,
  firstOpen,
  headline,
  liveLines,
  lotToCheck,
  paperOpened,
  papersTile,
  passDoes,
  passLabel,
  noUnitLine,
  passWalls,
  pickupTile,
  pickupToSend,
  rateChanged,
  ratesTile,
  ratesToSend,
  readinessProblem,
  seedPickup,
  seedRates,
  stanceOf,
  stateSentence,
  swapsToSend,
  unitChoices,
  unitPhrase,
  unitsTile,
  validatedIds,
  type PanelLine,
  type PickupDraft,
  type RateEdit,
  type TileState,
  type UnitSwap,
} from '../../domain/review'
import { RequestCard } from '../shared/RequestCard'
import {
  AskRow,
  AttachButton,
  Buckets,
  Chips,
  Cta,
  driveOff,
  EmptyState,
  Eyebrow,
  Field,
  FieldMsg,
  FORM,
  H1,
  Icon,
  Input,
  LinkButton,
  Opening,
  PaperRow,
  PillButton,
  Sub,
  Tag,
  Toggle,
  useOpenBucket,
  useSheet,
  useToast,
  type BucketSpec,
  type SheetCtl,
} from '../../ui'

const MODES = [
  { value: 'AIR', label: 'Air' },
  { value: 'ROAD', label: 'Road' },
]

/** Everything a write here touches, including this page's own two reads. */
const TOUCHED = ['cases', 'requests', 'request:', 'panel:', 'approvals', 'actions:']

export function Review() {
  const id = useParam('id')
  const sheet = useSheet()
  const toast = useToast()

  const request = useResource(id ? `request:${id}` : null, () => dims.request(id))
  const panel = useResource(id ? `panel:${id}` : null, () => dims.reviewPanel(id))
  const back = useAction(sendBackFromDesk, { invalidate: ['requests', 'request:', 'today', 'approvals'] })

  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set<string>())
  const [paperBusy, setPaperBusy] = useState<string | null>(null)
  const [swaps, setSwaps] = useState<Record<string, UnitSwap>>({})
  const [typedRates, setTypedRates] = useState<Record<string, RateEdit> | null>(null)
  const [typedPickup, setTypedPickup] = useState<PickupDraft | null>(null)
  const [picking, setPicking] = useState<string | null>(null)

  // Seeded at read time rather than in an effect: before anything is typed the
  // master is what shows, and after it the draft is, with no frame between.
  const rates = typedRates ?? (panel.data ? seedRates(panel.data) : {})
  const pickup = typedPickup ?? (panel.data ? seedPickup(panel.data) : NO_PICKUP)

  const tiles: TileState[] =
    request.data && panel.data
      ? [
          papersTile(request.data, opened),
          unitsTile(panel.data, swaps),
          ratesTile(panel.data, rates),
          pickupTile(pickup),
        ]
      : []

  /*
   * Which tile opens on landing is decided once, not on every render.
   *
   * `firstOpen` names the first tile that still needs something, and it was
   * being recomputed continuously: typing the last digit of a GST rate turned
   * the rates tile green, which moved the fallback along to Pickup, which
   * unmounted the panel the cursor was sitting in — so the first character
   * typed into "Why it differs" threw the reviewer onto another tab. Pressing
   * a tile writes the choice into the address; until then, the tile you
   * arrived on is the tile that stays open.
   */
  const landed = useRef<string | null>(null)
  if (landed.current === null && tiles.length) landed.current = firstOpen(tiles)
  const [open, toggle] = useOpenBucket(landed.current)

  const lot = panel.data ? lotToCheck(panel.data, swaps) : null
  const stock = useResource(lot ? `availability:${lot}` : null, () => dims.availability(lot ?? ''), {
    maxAge: 30_000,
  })

  const decide = useAction((body: Record<string, unknown>) => dims.reviewRequest(id, body), { invalidate: TOUCHED })
  const hold = useAction(() => dims.holdForStock(id), { invalidate: TOUCHED })
  const drop = useAction(() => dims.withdrawRequest(id), { invalidate: TOUCHED })
  const clone = useAction(cloneRequest)

  // A request whose leg exists is a case, and the case page owns it from there.
  const onward = request.data ? caseRedirect(request.data) : null
  useEffect(() => {
    if (onward) navigate(onward, { replace: true })
  }, [onward])

  if (!request.data || !panel.data) {
    const failed = request.error ?? panel.error
    if (!failed) return <Opening />
    return (
      <div className="pane">
        <H1>That request could not be opened.</H1>
        <Sub>{failed.message}</Sub>
      </div>
    )
  }
  if (onward) {
    return (
      <div className="pane">
        <H1>Opening the case.</H1>
      </div>
    )
  }

  const detail = request.data
  const facts = panel.data
  const stance = stanceOf(detail.status)

  /*
   * Correcting a paper from the review.
   *
   * The requestor can only reach a draft, and by the time a wrong file is
   * noticed the request has usually been submitted -- so the desk needs the
   * same two acts on the same papers. Both go through the store, which is
   * where every other write lives, and the new file goes up before the old
   * one comes off.
   */
  const swapPaper = async (code: string, file: File, replacing: string) => {
    setPaperBusy(code)
    try {
      await attachPaper(detail.id, code, file, replacing)
      request.refresh()
      toast.toast(`${file.name} is in its place.`)
    } catch (error) {
      toast.showError(error)
    } finally {
      setPaperBusy(null)
    }
  }

  const dropPaper = async (paper: RequestDetail['attachments'][number]) => {
    setPaperBusy(`rm:${paper.id}`)
    try {
      await removePaper(detail.id, paper.id)
      request.refresh()
      toast.toast(`${paper.fileName} taken off.`)
    } catch (error) {
      toast.showError(error)
    } finally {
      setPaperBusy(null)
    }
  }

  const judging = stance === 'judge'
  // Who a pass sends it to — the server's answer, whichever way it was routed.
  const approver = panel.data?.approverWillBe ?? null
  const matrix = detail.routingMode === 'MATRIX'
  /*
   * Every wall, not just the first.
   *
   * The button can only say one thing and the server refuses in one order, so
   * the first still goes on the button — but the tiles above were already
   * showing all four states, and a reviewer who could only read one sentence
   * discovered the rest by pressing a button that kept refusing. Four rounds
   * of that on REQ-2026-00033.
   */
  const walls = judging ? passWalls({ request: detail, panel: facts, opened, swaps, rates }) : []
  const reason = walls[0]?.says ?? null

  /*
   * Where the booking would be collected from, once the reviewer has moved it.
   *
   * The card reads the requestor's own choice off the request, and a swap here
   * does not touch that until the review is passed — so without this the
   * itinerary would keep saying Chennai while the units tile said Ahmedabad.
   */
  const firstLine = liveLines(facts).find((line) => !swaps[line.lineId]?.location) ?? liveLines(facts)[0]
  const swapped = Object.values(swaps)[0]?.location ?? null

  const markOpened = (paperId: string) => {
    setOpened((current) => new Set(current).add(paperId))
  }

  const setRate = (lineId: string, patch: Partial<RateEdit>) => {
    setTypedRates({ ...rates, [lineId]: { ...(rates[lineId] ?? NO_RATE), ...patch } })
  }

  const lotOf = async (catalogueNumber: string): Promise<AvailabilityUnit[] | null> => {
    try {
      return (await dims.availability(catalogueNumber)).units
    } catch (error) {
      toast.showError(error)
      return null
    }
  }

  const pickUnit = async (line: PanelLine) => {
    setPicking(line.lineId)
    const units = await lotOf(line.catalogueNumber)
    setPicking(null)
    if (!units) return

    /*
     * Nothing to pick is not a picker.
     *
     * It used to open the same sheet with its one option greyed and a verb
     * reading "Use this unit" — a dead end with no explanation and no way on.
     * The two things that actually help are holding the request until a unit
     * frees and telling the requestor, so those are what it offers.
     */
    const nothing = noUnitLine(units)
    if (nothing) {
      const answer = await sheet.open<'hold'>({
        eyebrow: 'Nothing free',
        title: line.description,
        sub: nothing,
        actions: [
          { label: 'Leave it as it is', value: null, tone: 'sec' },
          { label: 'Hold it for stock', value: 'hold', tone: 'primary' },
        ],
      })
      if (answer === 'hold') await holdIt()
      return
    }

    const chosen = await sheet.open<string>({
      eyebrow: 'Pick a unit',
      title: line.description,
      sub: 'The unit you pick prints on the challan.',
      body: (ctl) => <UnitPicker ctl={ctl} units={units} />,
      actions: [
        { label: 'Leave it as it is', value: null, tone: 'sec' },
        { label: 'Use this unit', value: FORM, tone: 'primary' },
      ],
      validate: (value) => (value ? null : 'Pick a unit first.'),
    })
    const unit = units.find((one) => one.assetId === chosen)
    if (!unit) return
    setSwaps({
      ...swaps,
      [line.lineId]: {
        assetId: unit.assetId,
        serialNumber: unit.unit,
        location: unit.location,
      },
    })
  }

  const pass = async () => {
    const rateRows = ratesToSend(facts, rates)
    const swapRows = swapsToSend(swaps)
    const result = await decide.run({
      decision: 'PASS',
      validatedDocumentIds: validatedIds(detail, opened),
      ...(swapRows.length ? { swaps: swapRows } : {}),
      ...(rateRows.length ? { rates: rateRows } : {}),
      pickup: pickupToSend(pickup),
    })
    if (!result) return
    void driveOff(result.autoApproved ? 'send' : 'dash')
    toast.toast(
      result.autoApproved
        ? 'Passed. The challan is drawn.'
        : approver
          ? `Passed. With ${approver} now.`
          : 'Passed. Sent for approval.',
    )
    navigate(paths.today())
  }

  const turnDown = async () => {
    const why = await sheet.askText({
      eyebrow: 'Decline',
      title: `Decline ${detail.requestRef}?`,
      sub: 'Every unit it claimed is free again.',
      placeholder: 'What they need to change.',
      action: 'Decline',
      back: 'Keep reviewing',
      requiredMessage: REJECT_NEEDS_REASON,
      multiline: true,
    })
    if (!why) return
    const result = await decide.run({
      decision: 'REJECT',
      reason: why.trim(),
      validatedDocumentIds: validatedIds(detail, opened),
    })
    if (!result) return
    toast.toast(`Declined. ${detail.requestor} has been told.`)
    navigate(paths.today())
  }

  /*
   * Back to whoever raised it, to be changed and sent again — a request
   * routed by the approval matrix only. One routed the old way is turned
   * down instead, as it always was.
   */
  const sendItBack = async () => {
    const why = await sheet.askText({
      eyebrow: 'Send it back',
      title: `Send ${detail.requestRef} back?`,
      sub: `${detail.requestor} changes it and sends it again; its units are held meanwhile.`,
      placeholder: 'What has to change.',
      action: 'Send it back',
      back: 'Keep reviewing',
      requiredMessage: 'Say what has to change, so the person it goes back to knows.',
      multiline: true,
    })
    if (!why) return
    if ((await back.run(detail.id, why.trim())) === null) return
    toast.toast(`Sent back. ${detail.requestor} has been told why.`)
    navigate(paths.today())
  }

  const holdIt = async () => {
    const yes = await sheet.confirm({
      eyebrow: 'Hold for stock',
      question: `Hold ${detail.requestRef} until a unit frees?`,
      consequence: 'It leaves your list and comes back when a unit is free.',
      yes: 'Hold it',
      no: 'Not yet',
    })
    if (!yes) return
    if (!(await hold.run())) return
    toast.toast('Held. It comes back when a unit frees.')
    navigate(paths.today())
  }

  const withdrawIt = async () => {
    const yes = await sheet.confirm({
      eyebrow: 'Withdraw',
      question: `Withdraw ${detail.requestRef}?`,
      consequence: `Every unit it claimed is free again, and ${approver ?? 'the approver'} is told.`,
      yes: 'Withdraw it',
      no: 'Leave it with them',
      danger: true,
    })
    if (!yes) return
    if (!(await drop.run())) return
    toast.toast('Withdrawn. The units are free again.')
    navigate(paths.today())
  }

  /*
   * A new draft from this one, for the same person: everything but the
   * instruments, the papers too (29-Sep-2026: "Enable Clone request option
   * ... specially when request is turned down by approver").
   */
  const cloneIt = async () => {
    const yes = await sheet.confirm({
      eyebrow: 'Clone request',
      question: `Clone ${detail.requestRef}?`,
      consequence: `A new draft for ${detail.requestor}, with everything but the instruments; the papers come too.`,
      yes: 'Clone it',
      no: 'Not now',
    })
    if (!yes) return
    const made = await clone.run(detail.id)
    if (!made) return
    toast.toast(`Cloned as ${made.requestRef}. Pick the instruments.`)
    navigate(paths.editRequest(made.id, 'what'))
  }

  /* One glyph per wall, so a reviewer sees which is which before reading. */
  const TILE_GLYPH: Readonly<Record<string, IconName>> = {
    papers: 'doc',
    units: 'box',
    rates: 'rupee',
    pickup: 'truck',
  }

  const specs: BucketSpec[] = tiles.map((tile) => ({
    key: tile.key,
    n: (
      <>
        {tile.done} <small>of {tile.total}</small>
      </>
    ),
    title: tile.title,
    tone: tile.tone,
    icon: TILE_GLYPH[tile.key] ?? 'doc',
    detail: tile.detail,
  }))

  const canHold = judging && !!lot && stock.data?.available === 0

  return (
    <div className="pane">
      <Eyebrow style={{ marginBottom: 6 }}>{eyebrowOf(detail)}</Eyebrow>
      <H1>{headline(detail)}</H1>
      <Sub>{stateSentence(detail)}</Sub>

      <div className="mt-18">
        <RequestCard
          request={detail}
          eyebrow={false}
          {...(swapped ? { fromPlace: swapped } : {})}
          {...(judging && firstLine
            ? {
                fromAction: (
                  <PillButton kind="outline" size="sm" onClick={() => void pickUnit(firstLine)}>
                    Collect it from somewhere else
                  </PillButton>
                ),
              }
            : {})}
          {...(judging ? { onOpenPaper: markOpened } : {})}
          paperRight={(paperId) => {
            const paper = detail.attachments.find((one) => one.id === paperId)
            return paper && paperOpened(paper, opened) ? (
              <Tag icon="tick">Opened</Tag>
            ) : (
              <Tag tone="grey">Not opened</Tag>
            )
          }}
        />
        <ApprovalChain request={detail} />
      </div>

      <Buckets buckets={specs} open={open} onToggle={toggle} columns={4} />

      {open === 'papers' ? (
        <PapersPanel
          request={detail}
          opened={opened}
          judging={judging}
          onOpen={markOpened}
          onAttach={(code, file, replacing) => void swapPaper(code, file, replacing)}
          onRemove={(paper) => void dropPaper(paper)}
          busy={paperBusy}
        />
      ) : null}

      {open === 'units' ? (
        <UnitsPanel
          panel={facts}
          swaps={swaps}
          judging={judging}
          picking={picking}
          onPick={(line) => void pickUnit(line)}
        />
      ) : null}

      {open === 'rates' ? (
        <RatesPanel panel={facts} rates={rates} judging={judging} onChange={setRate} />
      ) : null}

      {open === 'pickup' ? (
        <PickupPanel
          pickup={pickup}
          judging={judging}
          onChange={(patch) => setTypedPickup({ ...pickup, ...patch })}
        />
      ) : null}

      {judging ? (
        <>
          <div className="foot">
            <Cta reason={reason} busy={decide.running} onClick={() => void pass()}>
              {passLabel(approver)}
            </Cta>
            {matrix ? (
              <PillButton kind="outline" onClick={() => void sendItBack()}>
                Send it back
              </PillButton>
            ) : null}
            <PillButton kind="outline" onClick={() => void turnDown()}>
              Decline
            </PillButton>
            {canHold ? (
              <PillButton kind="outline" onClick={() => void holdIt()}>
                Hold it for stock
              </PillButton>
            ) : null}
            <LinkButton onClick={() => void cloneIt()}>Clone request</LinkButton>
            {reason ? null : <span className="kbd">{passDoes(approver)}</span>}
          </div>
          {walls.length > 1 ? (
            <div className="walls">
              <Eyebrow>And after that</Eyebrow>
              {walls.slice(1).map((wall) => (
                <div key={`${wall.tile}:${wall.says}`} className="wall">
                  <Icon name="bang" size={14} />
                  <span>{wall.says}</span>
                </div>
              ))}
            </div>
          ) : null}
          {decide.refusal ? <FieldMsg kind="block" error={decide.refusal} /> : null}
          {hold.refusal ? <FieldMsg kind="block" error={hold.refusal} /> : null}
          {back.refusal ? <FieldMsg kind="block" error={back.refusal} /> : null}
        </>
      ) : null}

      {stance === 'withApprover' ? (
        <>
          <div className="foot">
            <Tag tone="blue" icon="clock">
              with {detail.approver ?? approver ?? 'the approver'}
            </Tag>
            <LinkButton quiet onClick={() => void withdrawIt()}>
              Withdraw this request
            </LinkButton>
            <LinkButton onClick={() => void cloneIt()}>Clone request</LinkButton>
          </div>
          {drop.refusal ? <FieldMsg kind="block" error={drop.refusal} /> : null}
        </>
      ) : null}

      {/* Settled: declined, withdrawn or sent back. A declined one's way on is a changed one. */}
      {stance === 'settled' && detail.status !== 'DRAFT' ? (
        <div className="foot">
          {detail.status === 'REJECTED' ? (
            <Cta busy={clone.running} onClick={() => void cloneIt()}>
              Clone request
            </Cta>
          ) : (
            <PillButton kind="outline" busy={clone.running} onClick={() => void cloneIt()}>
              Clone request
            </PillButton>
          )}
        </div>
      ) : null}
      {clone.refusal ? <FieldMsg kind="block" error={clone.refusal} /> : null}
    </div>
  )
}

// ---- the papers -------------------------------------------------------------

/**
 * Every paper, what is still to read, and the way to correct a wrong one.
 *
 * It used to list only the unopened ones and go empty when the reading was
 * done, which read well until somebody noticed a file was the wrong file: the
 * row they wanted was the row that had just disappeared. So the list is all of
 * them, the tag says which are still to open, and each carries the two acts
 * the desk needs. A paper enclosed by mistake is the requestor's to fix on
 * their own draft and the desk's to fix here.
 */
function PapersPanel({
  request,
  opened,
  judging,
  onOpen,
  onAttach,
  onRemove,
  busy,
}: {
  request: RequestDetail
  opened: ReadonlySet<string>
  judging: boolean
  onOpen: (paperId: string) => void
  onAttach: (documentTypeCode: string, file: File, replacing: string) => void
  onRemove: (paper: RequestDetail['attachments'][number]) => void
  busy: string | null
}) {
  const left = request.attachments.filter((paper) => !paperOpened(paper, opened))
  const missing = request.missingDocuments

  return (
    <div className="card mt-16">
      <Eyebrow style={{ padding: '16px 20px 0' }}>{left.length ? 'Still to open' : 'Papers'}</Eyebrow>
      {request.attachments.length ? (
        request.attachments.map((paper) => (
          <PaperRow
            key={paper.id}
            paper={paper}
            {...(judging ? { onOpen: () => onOpen(paper.id) } : {})}
            right={
              <span className="acts">
                <Tag tone={paperOpened(paper, opened) ? 'green' : 'grey'}>
                  {paperOpened(paper, opened) ? 'Opened' : 'Not opened'}
                </Tag>
                <AttachButton
                  busy={busy === paper.documentTypeCode}
                  onFile={(file) => onAttach(paper.documentTypeCode, file, paper.id)}
                >
                  Replace
                </AttachButton>
                <PillButton size="sm" busy={busy === `rm:${paper.id}`} onClick={() => onRemove(paper)}>
                  Remove
                </PillButton>
              </span>
            }
          />
        ))
      ) : (
        <EmptyState>Nothing was required for this purpose.</EmptyState>
      )}
      {missing.length ? (
        <div style={{ padding: '4px 20px 18px' }}>
          <div className="chips">
            {missing.map((paper) => (
              <Tag key={paper.documentTypeCode} tone="red" icon="bang">
                Missing — {paper.label}
              </Tag>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}

// ---- the units ---------------------------------------------------------------

function UnitsPanel({
  panel,
  swaps,
  judging,
  picking,
  onPick,
}: {
  panel: ReviewPanel
  swaps: Readonly<Record<string, UnitSwap>>
  judging: boolean
  picking: string | null
  onPick: (line: PanelLine) => void
}) {
  return (
    <div className="card mt-16">
      <Eyebrow style={{ padding: '16px 20px 4px' }}>One unit a line</Eyebrow>
      {panel.lines.map((line) => {
        const swap = swaps[line.lineId]
        const struck = Boolean(line.struckAt)
        const bound = Boolean(line.unit) || Boolean(swap)
        return (
          <div className="flag" key={line.lineId}>
            <span className={struck ? 'tick off' : bound ? 'tick ok' : 'tick bad'}>
              <Icon name={struck ? 'minus' : bound ? 'tick' : 'bang'} size={15} />
            </span>
            <div>
              <div className="t" style={{ textDecoration: struck ? 'line-through' : 'none' }}>
                {line.description}
              </div>
              <div className="d mono">{line.catalogueNumber}</div>
              <div className="chips mt-8">
                {struck ? (
                  <Tag tone="grey">{line.struckReason ?? 'Lost to another booking'}</Tag>
                ) : swap ? (
                  <Tag icon="swap">
                    <span className="mono">{swap.serialNumber}</span> · {swap.location}
                  </Tag>
                ) : line.unit ? (
                  <Tag icon="box">
                    <span className="mono">{unitPhrase(line.unit)}</span>
                  </Tag>
                ) : (
                  <Tag tone="red" icon="bang">
                    No unit
                  </Tag>
                )}
                {line.unit?.onCase ? <Tag tone="grey">continues {line.unit.onCase}</Tag> : null}
                {line.contention.map((rival) => (
                  <Tag key={rival.requestRef} tone="yellow" icon="users">
                    Also asked for by {rival.requestor} ({rival.requestRef})
                  </Tag>
                ))}
              </div>
            </div>
            <div className="acts">
              {judging && !struck ? (
                <PillButton size="sm" busy={picking === line.lineId} onClick={() => onPick(line)}>
                  Pick a different unit
                </PillButton>
              ) : null}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** The lot, as chips. A unit that cannot be had is off and says why. */
function UnitPicker({ ctl, units }: { ctl: SheetCtl<string>; units: readonly AvailabilityUnit[] }) {
  const [picked, setPicked] = useState<string | null>(null)
  const choices = unitChoices(units)
  // The verb is greyed until a unit is chosen, rather than refusing afterwards.
  useEffect(() => {
    ctl.set(picked ?? '')
    ctl.block(picked ? null : 'Pick which unit goes.')
  }, [ctl, picked])
  if (!choices.length) return <EmptyState>No unit of this product exists.</EmptyState>
  return <Chips small options={choices} value={picked} onPick={setPicked} />
}

// ---- the rates ----------------------------------------------------------------

function RatesPanel({
  panel,
  rates,
  judging,
  onChange,
}: {
  panel: ReviewPanel
  rates: Readonly<Record<string, RateEdit>>
  judging: boolean
  onChange: (lineId: string, patch: Partial<RateEdit>) => void
}) {
  return (
    <div className="card mt-16">
      <Eyebrow style={{ padding: '16px 20px 0' }}>As it will print</Eyebrow>
      {liveLines(panel).map((line) => {
        const edit = rates[line.lineId] ?? NO_RATE
        const shown = effectiveRate(line, rates[line.lineId])
        const changed = rateChanged(line, rates[line.lineId])
        const owed = changed && !edit.reason.trim()
        return (
          <div key={line.lineId}>
            <div className="doc">
              <div className="meta">
                <div className="name">{line.description}</div>
                <div className="desc mono">{line.catalogueNumber}</div>
              </div>
              {judging ? (
                <div className="doc-fields">
                  <span className="k">HSN</span>
                  <span className="cell">
                    <Input
                      shape="hsn"
                      aria-label="HSN code"
                      placeholder="8 digits"
                      value={edit.hsnCode}
                      onChange={(value) => onChange(line.lineId, { hsnCode: value })}
                    />
                  </span>
                  <span className="k">GST %</span>
                  <span className="cell sm">
                    <Input
                      shape="gstRate"
                      aria-label="GST rate"
                      inputMode="decimal"
                      placeholder="18"
                      value={edit.gstRate}
                      onChange={(value) => onChange(line.lineId, { gstRate: value })}
                    />
                  </span>
                </div>
              ) : (
                <div className="chips">
                  <Tag tone="grey">HSN {shown.hsnCode || 'none'}</Tag>
                  <Tag tone="grey">GST {shown.gstRate || 'none'}%</Tag>
                </div>
              )}
            </div>
            {judging && changed ? (
              <div style={{ padding: '0 20px 16px' }}>
                <Field label="Why it differs" msg={owed ? <FieldMsg kind="block">{SAY_WHY}</FieldMsg> : undefined}>
                  <Input
                    block={owed}
                    placeholder="What the master has wrong."
                    value={edit.reason}
                    onChange={(value) => onChange(line.lineId, { reason: value })}
                  />
                </Field>
              </div>
            ) : null}
          </div>
        )
      })}
      {readinessBlock(panel)}
    </div>
  )
}

/**
 * A gate this screen cannot clear is still said out loud, in the API's words
 * and in full — a chip would truncate the one sentence that explains the day.
 */
function readinessBlock(panel: ReviewPanel) {
  const problem = readinessProblem(panel.readiness)
  if (!problem) return null
  return (
    <div style={{ padding: '0 20px 18px' }}>
      <FieldMsg kind="block">{problem}</FieldMsg>
    </div>
  )
}

// ---- the pickup ----------------------------------------------------------------

function PickupPanel({
  pickup,
  judging,
  onChange,
}: {
  pickup: PickupDraft
  judging: boolean
  onChange: (patch: Partial<PickupDraft>) => void
}) {
  if (!judging) {
    const said = [
      pickup.boxCount ? `${pickup.boxCount} boxes` : null,
      pickup.approxWeightKg ? `${pickup.approxWeightKg} kg` : null,
      pickup.dispatchMode ? pickup.dispatchMode.toLowerCase() : null,
      pickup.contactName || null,
      pickup.contactPhone || null,
    ].filter(Boolean)
    return (
      <div className="card pad mt-16">
        <Eyebrow>For the pickup form</Eyebrow>
        {said.length ? (
          <div className="chips mt-12">
            {said.map((one) => (
              <Tag key={one} tone="grey">
                {one}
              </Tag>
            ))}
          </div>
        ) : (
          <EmptyState>Nothing was answered for the pickup.</EmptyState>
        )}
      </div>
    )
  }

  return (
    <div className="card pad mt-16">
      <Eyebrow>For the pickup form</Eyebrow>
      <div className="fieldgrid">
        <Field label="Boxes">
          <Input
            shape="boxes"
            inputMode="numeric"
            placeholder="1"
            value={pickup.boxCount}
            onChange={(value) => onChange({ boxCount: value })}
          />
        </Field>
        <Field label="Weight, kg">
          <Input
            shape="weight"
            inputMode="decimal"
            placeholder="12"
            value={pickup.approxWeightKg}
            onChange={(value) => onChange({ approxWeightKg: value })}
          />
        </Field>
        <Field label="Pickup contact">
          <Input
            placeholder="Who the driver asks for"
            value={pickup.contactName}
            onChange={(value) => onChange({ contactName: value })}
          />
        </Field>
        <Field label="Their mobile">
          <Input
            shape="mobile"
            type="tel"
            inputMode="tel"
            placeholder="10 digits"
            value={pickup.contactPhone}
            onChange={(value) => onChange({ contactPhone: value })}
          />
        </Field>
        <Field label="Their email" optional>
          <Input
            placeholder="Where the docket reaches them"
            value={pickup.contactEmail}
            onChange={(value) => onChange({ contactEmail: value })}
          />
        </Field>
      </div>
      <AskRow question="Air or road">
        <Toggle options={MODES} value={pickup.dispatchMode || null} onPick={(value) => onChange({ dispatchMode: value })} />
      </AskRow>
    </div>
  )
}
