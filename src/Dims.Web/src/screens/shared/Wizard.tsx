/**
 * Raising a booking, one question at a time.
 *
 * The form this replaces was 2,246 lines on a single page, with a sticky rule
 * panel on the right and twenty-one paragraphs explaining itself. Here there
 * is one question, one control, and the consequences of the answer as chips
 * under it. The journey across the top is also the navigation.
 *
 * Where the draft begins. The API refuses a draft with no purpose, no line and
 * no window, and there is no PATCH, so the first five answers are held in the
 * browser and the draft is created when the dates are answered. From then on
 * it is a real request with a reference, and the papers attach to it.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  dims,
  type Category,
  type CustomerRow,
  type ProductRow,
  type RequestDetail,
  type RequestEdit,
  type StateRow,
} from '../../api/client'
import { invalidate, useAction, useResource } from '../../app/cache'
import { attachPaper, loadStates, previewRoute, removePaper, saveDraft } from '../../app/store/actions'
import { routeChips } from '../../domain/chain'
import { useSearchResource } from '../../app/store/search'
import { KEYS } from '../../app/store/keys'
import { navigate, useParam } from '../../app/router'
import { paths } from '../../app/routes'
import { useSession } from '../../app/session'
import {
  availabilityOf,
  blockerFor,
  catalogueFacts,
  addressChanged,
  answersFromDraft,
  createBody,
  editBody,
  forSomebodyElse,
  heldFor,
  heldKey,
  ownAnswers,
  demoWindowProblem,
  demoWindowSummary,
  fieldProblems,
  blankAfter,
  initialAnswers,
  optionsOf,
  pickupOf,
  sharedPickups,
  switchPickup,
  chooseUnit,
  unitOfLine,
  unitsOfLine,
  unitWords,
  issuesFor,
  pickupFor,
  shipToBody,
  stateNameOf,
  stepFrom,
  reachableTo,
  stepsFor,
  type Answers,
  type HeldAnswers,
  type StepKey,
  chosenFacts,
  leftLine,
  papersNeededLine,
  thingsLeft,
} from '../../domain/wizard'
import {
  AttachCards,
  Chips,
  Cta,
  driveOff,
  Eyebrow,
  Field,
  FieldMsg,
  FieldNote,
  Icon,
  Ident,
  Input,
  LinkButton,
  Pick,
  PickBar,
  PickList,
  PillButton,
  Question,
  Reveal,
  Stepper,
  Sub,
  Toggle,
  Trip,
  TruckLoader,
  useSheet,
  useToast,
  Where,
  type Paper,
} from '../../ui'
import type { RoutePreview } from '../../api/client'
import { pickupName } from '../../domain/journey/names'
import { PersonPicker } from './PersonPicker'
import { RequestCard } from './RequestCard'
import { tripEnd } from '../../domain/trip-end'


/*
 * Distributor is gone: the desk uses it and Channel partner for the same
 * kind of party, and the one rule that reads this field -- the declaration
 * letter -- already named both. Two words for one thing is two ways to file
 * the same movement.
 */
const PARTIES = ['Customer', 'Channel partner', 'Acme office', 'Tradeshow venue']
const FUNCTIONS = ['Sales', 'Service', 'Marketing', 'RAQA']
/** The three kinds of thing the demo inventory list holds, for browsing. */
const CATEGORIES = ['Instrument', 'Accessories', 'Software']
/** A browse pages on this many at a time. */
const PAGE = 25

/**
 * The gap that stops a challan, said on the row where the thing is chosen
 * rather than at the review, where nobody can do anything about it.
 */
const NO_HSN = 'No HSN yet. Sales Admin adds one before the challan.'

export function Wizard() {
  const session = useSession()
  const draftId = useParam('id') || null
  const stepRef = useParam('step') || '1'
  const sheet = useSheet()
  const toast = useToast()

  const isAdmin = session.persona === 'admin'
  const steps = useMemo(() => stepsFor(isAdmin), [isAdmin])
  const owner = `${session.me?.id ?? 'nobody'}:${session.persona}`
  /*
   * Held answers are this person's, in this persona, for this draft — or
   * nobody's. A draft opened without them is rebuilt from what the server
   * holds (below), which is what "Continue" and "Clone request" open.
   */
  const heldHere = heldFor(held(owner), owner, draftId)
  const [answers, setAnswers] = useState<Answers>(() =>
    ownAnswers(heldHere ?? initialAnswers(session.me, isAdmin), session.me, isAdmin),
  )
  const [rebuilt, setRebuilt] = useState<boolean>(!draftId || heldHere !== null)
  /*
   * Papers chosen on Purpose, before there is a draft to hang them on. The
   * draft is created when you leave When, so until then a file has nowhere to
   * go -- it waits here and is uploaded the moment there is somewhere. A
   * reload loses them, which is why the row says "ready" and not "attached".
   */
  const [pending, setPending] = useState<Record<string, File>>({})
  const stepKeyRef = useRef<StepKey>('for')
  /** The card on the last step: the thing being sent, which the truck pulls out of. */
  const sendCard = useRef<HTMLDivElement | null>(null)

  const draft = useResource(draftId ? `draft:${draftId}` : null, () => dims.request(draftId ?? ''), { maxAge: 2_000 })
  const states = useResource('states', loadStates, { maxAge: 600_000 })
  const categories = useResource(`categories:${answers.party}`, () => dims.categories(answers.party), {
    maxAge: 300_000,
  })
  const settings = session.settings

  useEffect(() => {
    if (rebuilt || !draft.data || !states.data) return
    setAnswers(ownAnswers(answersFromDraft(draft.data as RequestDetail, states.data, session.me?.id), session.me, isAdmin))
    setRebuilt(true)
  }, [rebuilt, draft.data, states.data, session.me, isAdmin])

  useEffect(() => {
    if (!rebuilt) return
    try {
      sessionStorage.setItem(heldKey(owner), JSON.stringify({ owner, draftId, answers } satisfies HeldAnswers))
    } catch {
      // Storage refused: the answers live as long as the page does.
    }
  }, [answers, owner, draftId, rebuilt])

  /*
   * Altering an answer voids every answer after it.
   *
   * The wizard goes one way, so a question further on was answered against
   * something that is no longer true: a purpose chosen for the old consignee,
   * two dates chosen for the old instrument. `blankAfter` comes before the
   * patch so a step may still seed a later field on purpose — naming the
   * person is also how the division is first known.
   */
  const set = (patch: Partial<Answers>) =>
    setAnswers((current) => ({ ...current, ...blankAfter(stepKeyRef.current), ...patch }))

  // One place, so it covers both the draft just created and one being edited.
  // `draft.refresh` and `toast` are new objects every render, and re-running
  // on them would upload the same file twice.
  useEffect(() => {
    const waiting = Object.entries(pending)
    if (!draftId || !waiting.length) return
    let live = true
    void (async () => {
      for (const [code, file] of waiting) {
        try {
          await dims.attach(draftId, code, file)
        } catch (error) {
          if (live) toast.showError(error)
        }
      }
      if (!live) return
      setPending({})
      draft.refresh()
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftId, pending])

  const step = stepFrom(steps, stepRef) ?? steps[0]
  // `set` is built before `step` is known, and closures over it would go stale.
  stepKeyRef.current = step?.key ?? 'for'
  const category = categories.data?.find((one) => one.categoryCode === answers.purpose) ?? null
  const missingPapers = (draft.data as RequestDetail | null)?.missingDocuments ?? []
  const context = {
    missingPapers: draftId ? missingPapers : [],
    allowanceDays: category?.legMaxDurationDays ?? null,
  }
  const blocker = step ? blockerFor(step.key, answers, context) : null
  // What the button says while it waits: how many things are left, and the first.
  const left = step && blocker ? (leftLine(thingsLeft(step.key, answers, context)) ?? blocker) : null
  /*
   * How far the questions have been answered, and the bounce for anything
   * further on. The breadcrumb no longer offers those steps; this catches the
   * other two ways in — a typed address, and a "carry on with this draft" link
   * from elsewhere that names the last step by key.
   */
  const reach = reachableTo(steps, answers, context)
  // A dot on the journey means you went past a step and left something, not
  // that you have not reached it yet.
  const passed = step ? issuesFor(steps.filter((one) => one.n < step.n), answers, context) : {}

  const goTo = (n: number, replace = false) => {
    navigate(draftId ? paths.editRequest(draftId, n) : paths.newRequest(n), replace ? { replace } : {})
  }

  const past = step !== undefined && step.n > reach
  useEffect(() => {
    if (past) goTo(reach, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [past, reach])

  const forOther = forSomebodyElse(answers, session.me?.id, isAdmin)
  const save = useAction(
    async () => {
      // The address travels with the request, so a refused request leaves no address behind.
      return dims.createRequest({ ...createBody(answers, forOther), shipTo: shipToBody(answers) })
    },
    { invalidate: ['requests'] },
  )

  /*
   * Once a draft exists, each Continue writes the step to it. It used to write
   * nothing after When, so a change made on an earlier step lived only in the
   * tab and the draft the reviewer read still said the old thing.
   */
  const update = useAction(
    async () => {
      const current = draft.data as RequestDetail | null
      const moved = addressChanged(answers, current?.shipTo ?? null)
      await saveDraft(draftId ?? '', { ...editBody(answers), ...(moved ? { shipTo: shipToBody(answers) } : {}) } as RequestEdit)
      return true
    },
    { invalidate: ['requests', `draft:${draftId ?? ''}`] },
  )

  const submit = useAction(async () => dims.submitRequest(draftId ?? ''), { invalidate: ['requests', 'cases'] })

  /** Anything answered at all, which is what makes "start again" worth offering. */
  const typed = Boolean(answers.forUserId ?? answers.lines.length ?? answers.shipToName.trim())

  const startOver = async (withDraft: boolean) => {
    const sure = await sheet.confirm({
      eyebrow: 'Start again',
      question: withDraft ? 'Delete this draft and start again?' : 'Start again?',
      consequence: withDraft
        ? 'Nobody has seen it. Every answer goes, and this cannot be undone.'
        : 'Every answer on this form goes.',
      yes: withDraft ? 'Delete it and start again' : 'Start again',
      no: 'Keep what I have',
      danger: true,
    })
    if (!sure) return
    if (withDraft && draftId) {
      await dims.deleteDraft(draftId).catch((error: unknown) => toast.showError(error))
      invalidate('requests')
    }
    forget(owner)
    setAnswers(initialAnswers(session.me, isAdmin))
    navigate(paths.newRequest(1))
  }

  const forward = async () => {
    if (!step) return
    // Answering the dates is where a plan becomes a draft the API will hold.
    if (step.key === 'when' && !draftId) {
      const created = await save.run()
      if (!created) return
      // What was held for a booking not yet written is this draft's now.
      forget(owner)
      invalidate('requests')
      navigate(paths.editRequest(created.id, step.n + 1), { replace: true })
      /*
       * No toast. The next step opens with a green panel saying the same
       * sentence word for word, and two copies of one message at one moment
       * teaches a person that the toast is decoration -- which is a bad habit
       * to give them before the toasts that matter.
       */
      return
    }
    if (step.key === 'send') {
      const sent = await submit.run()
      if (!sent) return
      forget(owner)
      // It went: the card shrinks away as the truck pulls out of it and drives off, and the
      // next screen opens under the truck once the card has gone.
      await driveOff('send', sendCard.current)
      const auto = (sent as { autoReview?: { passed: boolean; note?: string } }).autoReview
      toast.toast(
        auto?.passed ? 'Sent and reviewed. With the approver now.' : 'Sent. Sales Admin has it to review.',
      )
      navigate(isAdmin ? paths.today() : paths.requests())
      return
    }
    if (draftId && WRITES.has(step.key)) {
      const written = await update.run()
      if (!written) return
    }
    goTo(step.n + 1)
  }

  if (settings?.requestsFrozen) {
    return (
      <div className="pane">
        <Question>New requests are paused.</Question>
        {settings.requestsFrozenUntil ? <Sub>Expected back {settings.requestsFrozenUntil}.</Sub> : null}
        <div className="foot">
          <Cta href={isAdmin ? paths.today() : paths.requests()}>Back to your requests</Cta>
        </div>
      </div>
    )
  }

  if (!step) return null

  return (
    <div className="pane">
      <Stepper
        steps={steps.map((one) => ({
          n: one.n,
          label: one.label,
          href: draftId ? paths.editRequest(draftId, one.n) : paths.newRequest(one.n),
        }))}
        current={step.n}
        issues={passed}
        reach={reach}
      />

      <div className="mt-30">
        <Question>{step.question}</Question>
      </div>

      {draftId && draft.data ? (
        <div className="mt-12">
          <Reveal icon="tick">Saved as {draft.data.requestRef}. Nobody sees it until you send it.</Reveal>
        </div>
      ) : null}

      <div className="mt-22">
        {step.key === 'for' ? <ForStep answers={answers} set={set} settled={!!draftId} /> : null}
        {step.key === 'where' ? <WhereStep answers={answers} set={set} /> : null}
        {step.key === 'what' ? <WhatStep answers={answers} set={set} /> : null}
        {step.key === 'purpose' ? (
          <PurposeStep answers={answers} set={set} categories={categories.data ?? []} forOther={forOther} />
        ) : null}
        {step.key === 'when' ? <WhenStep answers={answers} set={set} category={category} /> : null}
        {step.key === 'papers' ? (
          <PapersStep
            request={draft.data as RequestDetail | null}
            category={category}
            onChanged={() => draft.refresh()}
          />
        ) : null}
        {step.key === 'send' && draft.data ? (
          <div ref={sendCard}>
            <RequestCard request={draft.data} viewer="REQUESTOR" />
          </div>
        ) : null}
      </div>

      {save.refusal ? <FieldMsg kind="block" error={save.refusal} /> : null}
      {submit.refusal ? <FieldMsg kind="block" error={submit.refusal} /> : null}

      <div className="foot">
        {step.n > 1 ? (
          <PillButton kind="soft" onClick={() => goTo(step.n - 1)}>
            Back
          </PillButton>
        ) : null}
        <Cta
          reason={left}
          busy={save.running || submit.running}
          onClick={() => void forward()}
        >
          {step.key === 'send' ? 'Submit request' : 'Continue'}
        </Cta>
        {/*
          * Putting the whole thing down.
          *
          * Two shapes of the same act: once a draft exists the row has to go
          * as well, and before that there is only what is held in this tab.
          * Either way it ends on a blank first question rather than back at a
          * list, because somebody who asks to start again means to start.
          */}
        {draftId ? (
          <LinkButton quiet onClick={() => void startOver(true)}>
            Delete this draft and start again
          </LinkButton>
        ) : typed ? (
          <LinkButton quiet onClick={() => void startOver(false)}>
            Start again
          </LinkButton>
        ) : null}
        {step.key === 'send' ? (
          <span className="kbd">Claims the units for you and sends it to Sales Admin.</span>
        ) : null}
      </div>
    </div>
  )
}

/** The steps whose answers a draft holds, written as each is left. */
const WRITES: ReadonlySet<StepKey> = new Set(['what', 'where', 'purpose', 'when'])

function held(owner: string): HeldAnswers | null {
  try {
    const raw = sessionStorage.getItem(heldKey(owner))
    return raw ? (JSON.parse(raw) as HeldAnswers) : null
  } catch {
    return null
  }
}

function forget(owner: string): void {
  try {
    sessionStorage.removeItem(heldKey(owner))
  } catch {
    // Storage refused: nothing was held.
  }
}

type Setter = (patch: Partial<Answers>) => void

// ---- step 1: who ------------------------------------------------------------

function ForStep({ answers, set, settled }: { answers: Answers; set: Setter; settled: boolean }) {
  const session = useSession()
  const mine = session.me

  /*
   * Who a booking is for decides who reviews and approves it, so once the
   * draft exists it is settled: the API does not take it on an edit, and a
   * form that offered to change it would be offering something it drops.
   */
  if (settled) {
    return (
      <div className="chips">
        <Reveal icon="user">{`For ${answers.forName ?? 'this person'}`}</Reveal>
        <span className="sub">Who a booking is for is settled once the draft exists.</span>
      </div>
    )
  }

  return (
    <>
      <Chips
        options={[
          { value: 'me', label: `Myself — ${mine?.displayName ?? ''}` },
          { value: 'other', label: 'Someone else' },
        ]}
        value={answers.forWhom}
        onPick={(who) =>
          who === 'me'
            ? set({
                forWhom: 'me',
                forUserId: mine?.id ?? null,
                forName: mine?.displayName ?? null,
                forDivision: mine?.division ?? null,
                division: mine?.division ?? null,
              })
            : set({ forWhom: 'other', forUserId: null, forName: null, forDivision: null, division: null })
        }
      />

      {answers.forWhom === 'other' ? (
        <div className="mt-22">
          <PersonPicker
            label="Whose booking is it"
            chosen={
              answers.forUserId && answers.forName
                ? {
                    id: answers.forUserId,
                    name: answers.forName,
                    ...(answers.forDivision ? { sub: answers.forDivision } : {}),
                  }
                : null
            }
            chosenNote="They own the case and get every reminder about it."
            onPick={(person) =>
              set({
                forUserId: person.id,
                forName: person.displayName,
                forDivision: person.division,
                division: person.division,
              })
            }
            onClear={() => set({ forUserId: null, forName: null, forDivision: null, division: null })}
          />
        </div>
      ) : null}

      {answers.forWhom === 'me' && answers.forName ? (
        <div className="chips mt-18">
          <Reveal icon="user">{answers.forName} owns the case and gets every reminder</Reveal>
          {answers.forDivision ? <Reveal tone="blue">{answers.forDivision}</Reveal> : null}
        </div>
      ) : null}
    </>
  )
}

// ---- step 2: where ----------------------------------------------------------

/**
 * Where it is going: one question, then the answer, then the corrections.
 *
 * This step opened on nine controls -- name, street, city, a select of
 * thirty-six states, pin code, receiver's name, mobile, GSTIN and five party
 * chips -- which is the first thing a requestor ever sees of DIMS and reads
 * as a tax return. Almost all of it is answered by the customer master the
 * moment a row is picked, so it is not asked until there is something to
 * correct.
 */
function WhereStep({ answers, set }: { answers: Answers; set: Setter }) {
  const [query, setQuery] = useState(answers.shipToName)
  const found = useSearchResource(query, { key: KEYS.customers, fetch: dims.customers })
  const states = useResource('states', loadStates, { maxAge: 600_000 })
  const nameOfState = (code: string | null) => stateNameOf(states.data ?? [], code)
  const [mode, setMode] = useState<'search' | 'confirm' | 'edit'>(() =>
    !answers.shipToName.trim() ? 'search' : answers.city && answers.state ? 'confirm' : 'edit',
  )
  const wrong = fieldProblems(answers)

  const take = (customer: CustomerRow) => {
    setQuery(customer.name)
    set({
      customerId: customer.id,
      shipToName: customer.name,
      addressLines: customer.addressLines ?? '',
      city: customer.city ?? '',
      state: customer.stateCode ?? '',
      stateName: nameOfState(customer.stateCode),
      pincode: customer.pincode ?? '',
      gstin: customer.gstin ?? '',
    })
    setMode(customer.city && customer.stateCode ? 'confirm' : 'edit')
  }

  const startOver = () => {
    setQuery('')
    set({ ...BLANK_SHIP_TO })
    setMode('search')
  }

  // The city comes out of the joined line so it can carry a pin: it is the
  // one part of an address anybody scans for.
  const address = [answers.addressLines, answers.pincode, answers.stateName]
    .map((part) => (part ?? '').trim())
    .filter(Boolean)
    .join(' · ')

  /*
   * The journey, before it is arranged.
   *
   * This is the same drawing the reviewer and the approver read, and it is why
   * What is asked first: the left-hand end is the pickup point of the unit
   * already chosen, so the requestor can see what they are setting up rather
   * than filling an address form in the abstract.
   */
  const from = pickupOf(answers.lines)
  const elsewhere = sharedPickups(answers.lines).filter((point) => point.key !== from?.key)

  return (
    <>
      <div className="card">
        <Trip
          from={{
            /* The whole address, because this is where a van is sent. */
            ...tripEnd(from ? { ...from, name: pickupName(from.label, from.city) } : null, {
              unknown: 'Not picked yet',
            }),
            /*
             * One booking is one collection point, so a second place is only
             * offered where every instrument on it has a free unit standing
             * there. Most of the time that is nowhere, and the absence says
             * the constraint as plainly as a sentence would.
             */
            under: elsewhere.length ? (
              <>
                <span className="small muted">Also free at</span>
                {elsewhere.map((point) => (
                  <button
                    key={point.key}
                    type="button"
                    className="opt sm"
                    onClick={() => set({ lines: switchPickup(answers.lines, point.key) })}
                  >
                    {pickupName(point.label, point.city)}
                  </button>
                ))}
              </>
            ) : null,
          }}
          to={{
            place: answers.city.trim() || 'Not set yet',
            ...(answers.shipToName.trim() ? { name: answers.shipToName.trim() } : {}),
            detail: [answers.addressLines, answers.pincode, answers.stateName]
              .map((part) => (part ?? '').trim())
              .filter(Boolean)
              .join(', '),
          }}
          note={answers.lines.length === 1 ? '1 instrument' : `${answers.lines.length} instruments`}
        />
      </div>

      <div className="mt-16">
        {mode === 'search' ? (
        <>
          <Input value={query} onChange={setQuery} placeholder="Customer or site name" autoFocus />
          {query.trim().length >= 2 ? (
            <PickList one cap empty={found.loading || found.settling ? 'Looking.' : 'Not in the master.'}>
              {(found.data ?? []).slice(0, 6).map((customer) => (
                <Pick
                  one
                  key={customer.id}
                  chosen={false}
                  onToggle={() => take(customer)}
                  name={`${customer.name}. ${customerFacts(customer)}`}
                  title={customer.name}
                  facts={customerFacts(customer)}
                  {...(customer.matchedByAlias ? { note: 'Found on an alias, not on this name.' } : {})}
                  statNote={customer.sapCustomerCode ? `SAP ${customer.sapCustomerCode}` : 'not in SAP'}
                />
              ))}
            </PickList>
          ) : null}
          <div className="mt-14">
            <LinkButton
              onClick={() => {
                set({ shipToName: query.trim() || answers.shipToName, customerId: null })
                setMode('edit')
              }}
            >
              Not in the master &mdash; type the address
            </LinkButton>
          </div>
        </>
      ) : (
        <>
          <div className="chose">
            <Icon name="building" size={15} />
            <span className="chose-body">
              <span className="chose-name">{answers.shipToName || 'This address'}</span>
              {address || answers.city.trim() ? (
                <span className="chose-line">
                  <Ident where={answers.city.trim() || null}>{address}</Ident>
                </span>
              ) : null}
              <span className="chose-why">
                {answers.customerId ? 'From the SAP customer master' : 'Typed, so no customer row is made'}
                {mode === 'confirm' ? (
                  <>
                    {' · '}
                    <LinkButton quiet onClick={() => setMode('edit')}>
                      something to correct
                    </LinkButton>
                  </>
                ) : null}
              </span>
            </span>
            <LinkButton onClick={startOver}>Change</LinkButton>
          </div>
        </>
        )}
      </div>

      {mode === 'edit' ? (
        <>
          <Field label="Name at the gate">
            <Input value={answers.shipToName} onChange={(shipToName) => set({ shipToName, customerId: null })} />
          </Field>
          <Field label="Street or site">
            <Input value={answers.addressLines} onChange={(addressLines) => set({ addressLines })} />
          </Field>
          <PlaceFields answers={answers} set={set} states={states.data ?? []} problem={wrong.pincode} />
        </>
      ) : null}

      {mode !== 'search' ? (
        <>
          {/* Who stands at the gate, in a section of its own rather than a line under the address. */}
          <div className="card pad mt-18">
            <Eyebrow>Who receives it</Eyebrow>
            <div className="fieldgrid mt-10">
              <Field label="Their name">
                <Input value={answers.contactName} onChange={(contactName) => set({ contactName })} />
              </Field>
              <Field label="Their mobile">
                <Input
                  value={answers.contactPhone}
                  shape="mobile"
                  onChange={(contactPhone) => set({ contactPhone })}
                  inputMode="tel"
                />
                <FieldNote>{wrong.contactPhone}</FieldNote>
              </Field>
            </div>
          </div>

          <Field label="GSTIN" optional>
            <Input shape="gstin" value={answers.gstin} onChange={(gstin) => set({ gstin })} />
            <FieldNote>{wrong.gstin}</FieldNote>
          </Field>

          <Field label="They are a" as="group">
            <Chips
              options={PARTIES.map((party) => ({ value: party, label: party }))}
              value={answers.party}
              onPick={(party) => set({ party: party ?? 'Customer' })}
              small
            />
          </Field>

          <div className="chips mt-18">
            {answers.party === 'Channel partner' ? (
              <Reveal tone="yellow" icon="doc">
                A channel partner declaration letter is needed
              </Reveal>
            ) : null}
            {/* The one fact Finance asks about, said where it can still be got. */}
            {!answers.gstin.trim() ? (
              <Reveal tone="yellow" icon="bang">
                No GSTIN &mdash; the challan prints an unregistered recipient
              </Reveal>
            ) : null}
            {answers.shipToName && !answers.contactName ? (
              <Reveal tone="yellow" icon="bang">
                No name at the gate &mdash; the courier asks for nobody
              </Reveal>
            ) : null}
          </div>
        </>
      ) : null}
    </>
  )
}

/** Everything the ship-to block holds, so "somewhere else" leaves nothing behind. */
const BLANK_SHIP_TO = {
  customerId: null,
  shipToName: '',
  addressLines: '',
  city: '',
  state: '',
  stateName: '',
  pincode: '',
  gstin: '',
} as const

/**
 * What tells two rows of the same name apart.
 *
 * Typing "TATA MEMORIAL" returned two rows reading "TATA MEMORIAL
 * HOSPITAL-BOMBAY" and a third whose city was "INDIA", and nothing on any of
 * them let a salesperson pick the right site. The street and the last four of
 * the registration are what do.
 */
function customerFacts(customer: CustomerRow): string {
  // The whole registration: a row is picked by it, and the last four were not always enough.
  const gstin = customer.gstin ? `GSTIN ${customer.gstin}` : 'no GSTIN on file'
  return [customer.addressLines, customer.city, customer.pincode, gstin].filter(Boolean).join(' · ')
}

/**
 * Pin code, city and state, which the master can answer for itself.
 *
 * `GET /reference/places` has ranked real triples out of the customer master
 * since the module was written, and `PlacePicker` was built against it -- and
 * the wizard, the one screen a requestor types an address into, called
 * neither. So the state was a raw list of thirty-six and the city was whatever
 * somebody typed, which is half of why nearness ranking never matched.
 */
function PlaceFields({
  answers,
  set,
  states,
  problem,
}: {
  answers: Answers
  set: Setter
  states: readonly StateRow[]
  problem?: string | undefined
}) {
  const places = useSearchResource(answers.pincode.trim(), {
    key: KEYS.places,
    fetch: dims.places,
    minLength: 6,
  })
  const offered = (places.data ?? []).filter((place) => place.city.trim() && !looksLikeNoise(place.city))
  const settled = answers.city.trim() !== '' && answers.state !== ''

  return (
    <>
      <div className="doc-fields mt-10">
        <Input
          value={answers.pincode}
          shape="pincode"
          onChange={(pincode) => set({ pincode })}
          placeholder="Pin code"
          inputMode="numeric"
        />
        <Input value={answers.city} onChange={(city) => set({ city })} placeholder="City" />
        <select
          className="input"
          aria-label="State"
          value={answers.state}
          onChange={(event) => set({ state: event.target.value, stateName: stateNameOf(states, event.target.value) })}
        >
          <option value="">State</option>
          {states.map((one) => (
            <option key={one.code} value={one.code}>
              {one.name}
            </option>
          ))}
        </select>
      </div>
      {problem ? <FieldMsg kind="block">{problem}</FieldMsg> : null}
      {/* The state is the one closed list, because it decides the GST split,
          so a suggestion fills both and typing something new is still fine. */}
      {!settled && offered.length ? (
        <div className="chips mt-10">
          {offered.slice(0, 3).map((place) => (
            <button
              key={`${place.city}-${place.stateCode}`}
              type="button"
              className="opt sm"
              onClick={() => set({ city: place.city, state: place.stateCode, stateName: place.stateName ?? '' })}
            >
              {place.city} · {place.stateName}
            </button>
          ))}
        </div>
      ) : null}
    </>
  )
}

/** The master's city column holds "INDIA" and bare state names; neither is a city. */
function looksLikeNoise(city: string): boolean {
  return /^(india|n\.?a\.?)$/i.test(city.trim())
}

// ---- step 3: what -----------------------------------------------------------

function WhatStep({ answers, set }: { answers: Answers; set: Setter }) {
  const [query, setQuery] = useState('')
  const [only, setOnly] = useState<string | null>(null)
  /** How far a browse has been paged: 25 at a time. */
  const [limit, setLimit] = useState(PAGE)
  /**
   * The catalogue, asked once the typing stops.
   *
   * This one is the reason the debounce exists: every call runs the whole
   * slot-ranking pipeline against 188 products, and typing "gelimager" asked
   * for it eight times.
   *
   * `minLength: 0` is what gives the step something to show before a word has
   * been typed. It opened on an empty box against 188 products with no way to
   * browse, so a requestor who did not already know the name had nowhere to
   * start.
   */
  /*
   * Asked with no destination, on purpose.
   *
   * This step used to be second and could rank stock by how near it stood to
   * the consignee. It is first now, and reading the destination anyway meant
   * reading an answer from a *later* question -- which, with a form held in
   * this tab between sessions, is how the step came to say "Nearest Patna
   * first" to somebody who had not been asked where it was going. The wizard
   * goes one way; a step reads what came before it and nothing else.
   */
  const products = useSearchResource(query, {
    minLength: 0,
    key: (term) => KEYS.products(term, {}, { kind: only, limit }),
    fetch: (term) => dims.products(term, {}, { category: only, limit }),
  })
  const first = answers.lines[0]
  const locked = first ? { key: first.pickupKey, label: first.pickupLabel } : null

  const add = (product: ProductRow) => {
    // The same point the row's own count was drawn from, so a row that offers
    // itself and an add that succeeds are one condition rather than two.
    const point = pickupFor(product, locked)
    if (!point) return
    const taken = new Set(answers.lines.map((line) => line.slotId))
    const slot = point.slots.find((one) => !taken.has(one.slotId))
    set({
      lines: [
        ...answers.lines,
        {
          productId: product.id,
          catalogueNumber: product.catalogueNumber,
          description: product.description,
          slotId: slot?.slotId ?? null,
          pickupKey: point.key,
          pickupLabel: point.label,
          // What the row says about it once chosen.
          category: product.category ?? null,
          movesAt: product.movesAt ?? null,
          // Carried so the Where step can show the address and offer the
          // others without asking the catalogue a second time.
          options: optionsOf(product),
        },
      ],
    })
  }

  const remove = (productId: string) => set({ lines: answers.lines.filter((line) => line.productId !== productId) })

  // The server browses by kind now; the rows are its answer, in full.
  const rows = products.data ?? []
  const more = rows.length >= limit
  const chosen = answers.lines.length

  return (
    <>
      {/* The order it is actually in: no destination has been named yet. */}
      <Sub>What is free, nearest Chennai first.</Sub>
      <div className="mt-12">
        <Input
          value={query}
          onChange={(value) => {
            setQuery(value)
            setLimit(PAGE)
          }}
          placeholder="Instrument name or catalogue number"
        />
      </div>

      {/*
        * Something to press before anything has been typed, and still there
        * after: a kind chosen went on filtering the results once the chips
        * vanished, and nothing on screen said so.
        */}
      <div className="chips mt-12">
        {CATEGORIES.map((name) => (
          <button
            key={name}
            type="button"
            className={`opt sm${only === name ? ' on' : ''}`}
            aria-pressed={only === name}
            onClick={() => {
              setOnly(only === name ? null : name)
              setLimit(PAGE)
            }}
          >
            {name}
          </button>
        ))}
      </div>

      {/* "Nothing matches" is only true once the asking has finished. */}
      <PickList cap empty={products.loading || products.settling ? 'Looking.' : 'Nothing matches.'}>
        {rows.map((product) => {
          const inBasket = answers.lines.some((line) => line.productId === product.id)
          const free = availabilityOf(product, locked)
          const facts = catalogueFacts(product)
          /*
           * What a press does besides adding a line.
           *
           * Taking a unit that is standing at a customer joins the case it is
           * already on, which is right and is the largest thing the product
           * does without being asked. It used to be invisible until the
           * requestor was refused their own delivery.
           */
          const notes = [free.joins, product.readyForChallan ? '' : NO_HSN].filter(Boolean)
          return (
            <Pick
              key={product.id}
              chosen={inBasket}
              onToggle={() => (inBasket ? remove(product.id) : add(product))}
              {...(free.refuse && !inBasket ? { refuse: free.refuse } : {})}
              name={[
                product.description,
                facts,
                free.refuse ?? `${free.count} at ${free.where}`,
                free.joins ?? '',
              ]
                .filter(Boolean)
                .join('. ')}
              title={product.description}
              facts={facts}
              {...(notes.length ? { note: notes.join(' · ') } : {})}
              stat={free.count}
              statNote={<Where size="sm" quiet>{free.where}</Where>}
            />
          )
        })}
      </PickList>
      {more && !products.loading ? (
        <div className="mt-10">
          <LinkButton onClick={() => setLimit(limit + PAGE)}>Show more</LinkButton>
        </div>
      ) : null}

      {/* The answer to a press, always on screen. */}
      <PickBar quiet={chosen === 0} lead={chosen ? `${chosen} chosen` : 'Nothing chosen yet'}>
        {chosen ? (
          <>
            {/*
              * Rows, not chips: what each is, where it is collected and what it
              * moves at. The chips said the description alone (note 4).
              */}
            <span className="chosen-rows">
              {answers.lines.map((line) => {
                /*
                 * Which unit (29-Sep-2026: "Allow requester to choose specific
                 * unit"): the nearest free one is bound as the row is added, and
                 * the others standing at the same place are a choice away. Sales
                 * Admin may still change it at the review.
                 */
                const units = unitsOfLine(line)
                const bound = unitOfLine(line)
                return (
                  <span className="chosen-row" key={line.productId}>
                    <span className="cr-name">{line.description}</span>
                    <span className="cr-facts">{chosenFacts(line, pickupName(line.pickupLabel))}</span>
                    {units.length > 1 ? (
                      <select
                        className="input cr-unit"
                        aria-label={`Which unit of ${line.description}`}
                        value={line.slotId ?? ''}
                        onChange={(event) => set({ lines: chooseUnit(answers.lines, line.productId, event.target.value) })}
                      >
                        {units.map((unit) => (
                          <option key={unit.slotId} value={unit.slotId}>
                            {unitWords(unit)}
                          </option>
                        ))}
                      </select>
                    ) : bound?.unit ? (
                      <span className="cr-facts">{`Unit ${bound.unit}`}</span>
                    ) : null}
                    <LinkButton quiet onClick={() => remove(line.productId)}>
                      Remove<span className="sr"> {line.description}</span>
                    </LinkButton>
                  </span>
                )
              })}
            </span>
            <span className="pb-note">One request, one pickup point.</span>
          </>
        ) : (
          'Press a row to add it. More than one is fine.'
        )}
      </PickBar>
    </>
  )
}

// ---- step 4: purpose --------------------------------------------------------

function PurposeStep({
  answers,
  set,
  categories,
  forOther,
}: {
  answers: Answers
  set: Setter
  categories: readonly Category[]
  /** The desk raising it for somebody else: only then is the route asked about them. */
  forOther: boolean
}) {
  const category = categories.find((one) => one.categoryCode === answers.purpose) ?? null
  const papersLine = papersNeededLine(category?.requestDocuments ?? [])
  /*
   * Who it will reach, asked of the server — the same resolver the submit
   * calls, whether it routes by the category table or the approval matrix.
   * A requester the matrix does not name is told here, before the last step,
   * rather than at the Send button.
   */
  const division = answers.division
  const route = useResource(
    category && division ? `route:${forOther ? answers.forUserId : 'me'}:${category.categoryCode}:${division}` : null,
    () =>
      previewRoute({
        ...(forOther && answers.forUserId ? { requestorUserId: answers.forUserId } : {}),
        categoryCode: category?.categoryCode ?? '',
        division: division ?? 'LSG',
        isOnwardLeg: false,
      }),
    { maxAge: 30_000 },
  )

  /*
   * The route while it reloads is the route it was: the panel keeps its last
   * answer instead of emptying and refilling as each choice is pressed.
   */
  const lastRoute = useRef<RoutePreview | null>(null)
  if (route.data) lastRoute.current = route.data
  const shownRoute = category && division ? (route.data ?? lastRoute.current) : null
  const chain = routeChips(shownRoute)

  return (
    <>
      {/*
        * A purpose is a card to press, the heaviest thing on the step: its
        * name and its allowance. They were chips like the facts under them,
        * so a choice and a fact looked the same (note 7).
        */}
      <div className="purpose-cards" role="group" aria-label="What it is for">
        {categories.map((one) => (
          <button
            key={one.categoryCode}
            type="button"
            className="purpose-card"
            aria-pressed={answers.purpose === one.categoryCode}
            onClick={() => set({ purpose: one.categoryCode })}
          >
            <span className="pc-name">{one.name}</span>
            <span className="pc-meta">
              {one.legMaxDurationDays ? `${one.legMaxDurationDays} days from installation` : 'No fixed allowance'}
            </span>
          </button>
        ))}
      </div>

      <div className="fieldgrid mt-18">
        <Field label="Whose division" as="group" required>
          <Toggle
            options={[
              { value: 'LSG' as const, label: 'LSG' },
              { value: 'CDG' as const, label: 'CDG' },
            ]}
            value={answers.division}
            onPick={(division) => set({ division })}
          />
        </Field>
        <Field label="Requesting function" as="group">
          <Toggle
            options={FUNCTIONS.map((one) => ({ value: one, label: one }))}
            value={answers.requestingFunction}
            onPick={(requestingFunction) => set({ requestingFunction })}
          />
        </Field>
      </div>

      {/*
        * What the purpose commits you to, in rows that never move: the same
        * three in the same order, whatever is chosen. They were chips that
        * shuffled as the route came back (note 7).
        */}
      <div className="card facts commits mt-18">
        <div className="korow">
          <span className="fv">
            <span className="f">Allowance</span>
            <span className={category ? 'v plain' : 'v plain quiet'}>
              {category
                ? category.legMaxDurationDays
                  ? `${category.legMaxDurationDays} days from installation`
                  : 'No fixed allowance'
                : 'Pick a purpose'}
            </span>
          </span>
        </div>
        <div className="korow">
          <span className="fv">
            <span className="f">Route</span>
            <span className={chain.length ? 'v plain' : 'v plain quiet'}>
              {chain.length ? (
                <span className="chain">
                  {chain.map((one, i) => (
                    <span key={one.key} className="chain">
                      {i ? <Icon name="chevR" size={12} /> : null}
                      {one.text}
                    </span>
                  ))}
                </span>
              ) : category && division ? (
                'Asking who it reaches'
              ) : (
                'Pick a purpose and a division'
              )}
            </span>
          </span>
        </div>
        <div className="korow">
          <span className="fv">
            <span className="f">Papers needed</span>
            <span className={papersLine ? 'v plain' : 'v plain quiet'}>
              {papersLine ?? (category ? 'None for this purpose' : 'Pick a purpose')}
            </span>
          </span>
        </div>
      </div>
      {shownRoute?.refused ? <FieldNote>{shownRoute.refused}</FieldNote> : null}
    </>
  )
}

// ---- step 5: when -----------------------------------------------------------

function WhenStep({ answers, set, category }: { answers: Answers; set: Setter; category: Category | null }) {
  const today = new Date().toISOString().slice(0, 10)
  const allowance = category?.legMaxDurationDays ?? null
  const planned = demoWindowSummary(answers, allowance)
  const broken = demoWindowProblem(answers, allowance, today)
  /*
   * The two dates side by side in the field grid, labels on one line. They
   * sat in a flex row, where the second label took the stacked-field margin
   * and hung lower than the first (note 8).
   */
  return (
    <>
      <div className="fieldgrid">
        <Field label="Demo date">
          <Input type="date" min={today} value={answers.demoDate} onChange={(demoDate) => set({ demoDate })} />
        </Field>
        <Field label="Back by">
          <Input
            type="date"
            min={answers.demoDate || today}
            value={answers.expectedReturnDate}
            onChange={(expectedReturnDate) => set({ expectedReturnDate })}
          />
        </Field>
      </div>

      {answers.purpose === 'H' ? (
        <>
          <Field label="Tender number">
            <Input value={answers.tenderNumber} onChange={(tenderNumber) => set({ tenderNumber })} />
          </Field>
          <div className="fieldgrid mt-18">
            <Field label="Demonstration">
              <Input
                type="datetime-local"
                value={answers.demonstrationAt}
                onChange={(demonstrationAt) => set({ demonstrationAt })}
              />
            </Field>
            <Field label="Venue">
              <Input value={answers.venue} onChange={(venue) => set({ venue })} />
            </Field>
          </div>
        </>
      ) : null}

      <Field label="A note for Sales Admin" optional>
        <Input multiline value={answers.remarks} onChange={(remarks) => set({ remarks })} />
      </Field>

      <div className="chips mt-18">
        {/*
          The plan, said back. A form that only speaks to say no leaves
          somebody wondering whether it read the dates at all — and the length
          is the fact the approver is weighing, which was nowhere on screen.
          The refusal has its own place beside the button, so it is not
          repeated here.
        */}
        {planned && !broken ? <Reveal tone="green" icon="tick">{planned}</Reveal> : null}
        <Reveal tone="grey" icon="info">
          The real return-by date is set when it is installed
        </Reveal>
        {allowance && !planned ? <Reveal icon="clock">{allowance} days allowed from installation</Reveal> : null}
      </div>
    </>
  )
}

// ---- step 6: papers ---------------------------------------------------------

function PapersStep({
  request,
  category,
  onChanged,
}: {
  request: RequestDetail | null
  category: Category | null
  onChanged: () => void
}) {
  const toast = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  if (!request) {
    return (
      <div className="empty">
        <TruckLoader size="sm" label="Finding the papers." />
      </div>
    )
  }

  const wanted = category?.requestDocuments ?? []
  const have = new Map(request.attachments.map((paper) => [paper.documentTypeCode, paper]))

  /**
   * Attach, or put a different file where one already is.
   *
   * The new one goes up first and the old one comes off afterwards, so a
   * failed upload leaves the original where it was rather than leaving the
   * row empty. Removing is a soft delete: the bytes and the hash stay, because
   * an auditor asking what was on file when a decision was taken has to be
   * able to see it.
   */
  const attach = async (code: string, file: File) => {
    const already = have.get(code)
    setBusy(code)
    try {
      await attachPaper(request.id, code, file, already?.id)
      onChanged()
      toast.toast(already ? `${file.name} is in its place.` : `${file.name} attached.`)
    } catch (error) {
      toast.showError(error)
    } finally {
      setBusy(null)
    }
  }

  const remove = async (paper: Paper) => {
    setBusy(`rm:${paper.id}`)
    try {
      await removePaper(request.id, paper.id)
      onChanged()
      toast.toast(`${paper.fileName} taken off.`)
    } catch (error) {
      toast.showError(error)
    } finally {
      setBusy(null)
    }
  }

  if (!wanted.length) return <Sub>No papers are needed for this purpose.</Sub>

  /*
   * Two groups: what the booking cannot go without, marked as a required field
   * is, and then what helps. Every paper looked mandatory when they were one
   * list (note 10). The cards are the ones the desk uses on a movement, which
   * carry Replace and Remove.
   */
  const needed = wanted.filter((paper) => paper.isMandatory)
  const optional = wanted.filter((paper) => !paper.isMandatory)
  const cards = (list: typeof wanted) =>
    list.map((paper) => ({
      code: paper.documentTypeCode,
      title: paper.label,
      required: paper.isMandatory,
      paper: have.get(paper.documentTypeCode) ?? null,
    }))
  return (
    <>
      {needed.length ? (
        <div className="papers-group">
          <Eyebrow>Needed to send</Eyebrow>
          <AttachCards
            cards={cards(needed)}
            onAttach={(code, file) => void attach(code, file)}
            onRemove={(paper) => void remove(paper)}
            busy={busy}
          />
        </div>
      ) : null}
      {optional.length ? (
        <div className="papers-group">
          <Eyebrow>Optional</Eyebrow>
          <Sub>Attach them if you have them. The booking can go without.</Sub>
          <AttachCards
            cards={cards(optional)}
            onAttach={(code, file) => void attach(code, file)}
            onRemove={(paper) => void remove(paper)}
            busy={busy}
          />
        </div>
      ) : null}
    </>
  )
}
