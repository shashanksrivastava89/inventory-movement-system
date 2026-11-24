/**
 * Sending an instrument on to the next customer, without it coming home.
 *
 * Five questions, and nothing else. The screen this replaces opened on a
 * two-column layout with a list of every released unit on the left and three
 * paragraphs of explanation on the right, which is a lot of page for a
 * decision that is really "who next, and who owns it".
 *
 * It raises a real booking. There is no path in the API that adds a leg to a
 * case without a submitted request behind it, and this is not an exception to
 * that — it fills the same form in fewer keystrokes.
 */

import { useState } from 'react'
import { dims, type CustomerRow } from '../../api/client'
import { useAction, useCaseActions, useCategories, useRequestsForCase, useResource } from '../../app/cache'
import { useSearchResource } from '../../app/store/search'
import { KEYS } from '../../app/store/keys'
import { useCase } from '../../app/store/hooks'
import { loadRequest, loadStates } from '../../app/store/actions'
import { pendingOnwardLine, pendingOnwardOf, raisedSentence } from '../../domain/onward'
import { navigate, useParam } from '../../app/router'
import { paths } from '../../app/routes'
import { liveLeg } from '../../domain/journey/legs'
import { placeOfLeg } from '../../domain/place'
import { withTheRest } from '../../domain/today'
import { stateNameOf } from '../../domain/wizard'
import { PersonPicker } from '../shared/PersonPicker'
import {
  AttachButton,
  Cta,
  driveOff,
  Eyebrow,
  Field,
  FieldMsg,
  Ident,
  Input,
  Opening,
  PillButton,
  Question,
  Reveal,
  Row,
  RowList,
  Status,
  Sub,
  Tag,
  Trip,
  useToast,
} from '../../ui'
import { tripEnd } from '../../domain/trip-end'

export function OnwardMove() {
  const caseId = useParam('id')
  const toast = useToast()

  // One case. This used to load every case the reader could see to find it.
  const detail = useCase(caseId || null)
  const one = detail.data
  const leg = one ? liveLeg(one.legs) : undefined
  const categories = useCategories()
  const states = useResource('states', loadStates, { maxAge: 600_000 })
  const category = categories.data?.find((each) => each.name === one?.categoryName) ?? null

  const [query, setQuery] = useState('')
  const [to, setTo] = useState<CustomerRow | null>(null)
  /*
   * The holder owns it unless somebody else is picked. "Somebody else" used to
   * clear a field the picker was never reading, so the holder's card came
   * straight back and nobody else could ever be chosen.
   */
  const [ownerOther, setOwnerOther] = useState(false)
  const [ownerId, setOwnerId] = useState<string | null>(null)
  const [ownerName, setOwnerName] = useState<string | null>(null)
  const requests = useRequestsForCase(caseId || null)
  const actions = useCaseActions(caseId || null)
  const waiting = pendingOnwardOf(requests.data ?? [])
  const [contactName, setContactName] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  /*
   * Who hands it over: the person holding it, unless the desk says otherwise.
   * The carrier asks for them and the docket goes to them. People carry no
   * phone number in DIMS, so the mobile is asked for every time.
   */
  const [hand, setHand] = useState<{ name: string; email: string; phone: string } | null>(null)
  const [remarks, setRemarks] = useState('')
  const [papers, setPapers] = useState<Record<string, File>>({})
  const [sendHome, setSendHome] = useState(false)

  const found = useSearchResource(query, { key: KEYS.customers, fetch: dims.customers })

  const wanted = category?.onwardLegRequiresDocuments
    ? (category.requestDocuments ?? []).filter((paper) => paper.isMandatory)
    : []
  const stillToAttach = wanted.filter((paper) => !papers[paper.documentTypeCode])

  const raise = useAction(
    async () => {
      if (!to || !one) return null
      const handing = hand ?? { name: one.requestor, email: one.requestorEmail, phone: '' }
      const created = await dims.createRequest({
        demoCaseId: one.id,
        categoryCode: category?.categoryCode ?? '',
        division: one.division,
        ...((ownerOther ? ownerId : one.requestorUserId) ? { requestorUserId: ownerOther ? ownerId : one.requestorUserId } : {}),
        requestingFunction: 'Sales',
        customerId: to.id,
        // The address with the booking, in one transaction: a refusal leaves no address behind.
        shipTo: {
          customerId: to.id,
          partyType: 'CUSTOMER',
          name: to.name,
          addressLines: to.addressLines ?? to.city ?? '',
          city: to.city ?? '',
          state: stateNameOf(states.data ?? [], to.stateCode),
          pincode: to.pincode ?? null,
          gstin: to.gstin ?? null,
          contactName: contactName.trim() || null,
          contactPhone: contactPhone.trim() || null,
        },
        pickupContactName: handing.name.trim(),
        pickupContactPhone: handing.phone.trim(),
        ...(handing.email.trim() ? { pickupContactEmail: handing.email.trim() } : {}),
        shipToPartyType: 'CUSTOMER',
        remarks: remarks.trim() || `Onward move on ${one.caseRef}`,
        // No lines: every unit in the box goes, and the API derives them from
        // the movement rather than letting a client pick a different product.
        lines: [],
      })
      // Papers go on before submission, because submission is what the
      // document gate refuses — attaching afterwards would be too late.
      for (const [code, file] of Object.entries(papers)) {
        await dims.attach(created.id, code, file)
      }
      await dims.submitRequest(created.id)
      // What raising it did, read back rather than assumed: who has it now.
      return loadRequest(created.id)
    },
    { invalidate: ['requests', 'cases', 'actions:'] },
  )

  const goHome = useAction(async () => dims.requestReturn(leg?.id ?? ''), {
    invalidate: ['requests', 'cases', 'actions:'],
  })

  if (!one || !leg) {
    return detail.loading ? <Opening /> : <div className="empty">This case is not open.</div>
  }

  const clock = one.caseClock
  // Every unit on the movement goes on with it, so the question names them all.
  const what = withTheRest(one.instrument, leg.unitCount)
  const handing = hand ?? { name: one.requestor, email: one.requestorEmail, phone: '' }
  const setHanding = (patch: Partial<typeof handing>) => setHand({ ...handing, ...patch })
  // The server's own sentence when an onward booking is already waiting.
  const onwardRefusal =
    (actions.data?.[leg.id] ?? []).find((action) => action.trigger === 'RAISE_ONWARD_LEG')?.blockedReason ?? null
  const blocker = waiting
    ? (onwardRefusal ?? pendingOnwardLine(waiting))
    : ownerOther && !ownerId
      ? 'Pick who owns the booking.'
      : !to
    ? 'Pick who it goes to next.'
    : !to.city || !stateNameOf(states.data ?? [], to.stateCode)
      ? 'That address has no city and state, and the challan needs both.'
      : !handing.name.trim()
        ? 'Name who hands it over at the pickup.'
        : !handing.phone.trim()
          ? 'Give the mobile of whoever hands it over.'
          : stillToAttach.length
            ? `${stillToAttach.map((paper) => paper.label).join(', ')} still to attach.`
            : null

  // The API refuses a booking addressed to the warehouse and says where the
  // return lives. So does this screen, with the button rather than the words.
  const refusal = raise.refusal
  const isHomeAddress = refusal?.code === 'RETURN_IS_NOT_A_BOOKING'

  const send = async () => {
    const raised = await raise.run()
    if (!raised) return
    void driveOff('send')
    toast.toast(raisedSentence(raised))
    navigate(paths.case(one.id))
  }

  const home = async () => {
    setSendHome(true)
    const done = await goHome.run()
    setSendHome(false)
    if (!done) return
    void driveOff('dash')
    toast.toast(done.challanNumber ? `On its way home. ${done.challanNumber} drawn.` : 'Return raised.')
    navigate(paths.move(done.returnLegId))
  }

  return (
    <div className="pane">
      <Eyebrow>{one.caseRef}</Eyebrow>
      <div className="mt-6">
        <Question>{(leg.unitCount ?? 1) > 1 ? `Where do ${what} go next?` : `Where does ${what} go next?`}</Question>
      </div>
      <Sub>With {one.requestor}.</Sub>

      {/*
        * The next leg, drawn before it exists. Same shape as the request card,
        * the movement page and the case page: where it stands, where it is
        * going, and the state it is in on the line between them. The sentence
        * this replaces said where it was in prose and left the destination —
        * the thing the screen is for — as a search box further down.
        */}
      <div className="card mt-14">
        <Trip
          from={tripEnd(leg.toAddress, { city: one.currentCity, name: one.currentlyAt })}
          to={tripEnd(to ? { ...to, state: stateNameOf(states.data ?? [], to.stateCode) } : null, {
            unknown: 'Not chosen yet',
          })}
          badge={<Status place={placeOfLeg(leg.status, leg)} />}
        />
      </div>

      <div className="chips mt-14">
        {clock.started && !clock.stopped ? (
          clock.remainingDays <= 0 ? (
            <Reveal tone="red" icon="clock">
              Past the 180-day limit — it should go home, not on
            </Reveal>
          ) : clock.remainingDays <= 30 ? (
            <Reveal tone="yellow" icon="clock">
              {clock.remainingDays} days of GST life left, and the next customer inherits them
            </Reveal>
          ) : (
            <Reveal icon="clock">{clock.remainingDays} days of GST life left</Reveal>
          )
        ) : null}
      </div>

      <Field label="Who it goes to">
        <Input value={query} onChange={setQuery} placeholder="Customer or site name" />
      </Field>
      {!to && query.trim().length >= 2 ? (
        <RowList empty={found.loading ? 'Looking.' : 'Nothing matches.'}>
          {(found.data ?? []).slice(0, 6).map((customer) => (
            <Row
              key={customer.id}
              onClick={() => {
                setTo(customer)
                setQuery(customer.name)
              }}
              title={customer.name}
              identity={<Ident where={customer.city}>{customer.sapCustomerCode}</Ident>}
              chips={customer.matchedByAlias ? <Tag tone="grey">matched on an alias</Tag> : null}
              cols="0 minmax(0, 1fr) 0 minmax(0, 200px) 0 28px"
            />
          ))}
        </RowList>
      ) : null}
      {/* The address itself is the right-hand end of the itinerary above. */}
      {to ? (
        <div className="chips mt-12">
          {to.gstin ? <Tag tone="grey">GSTIN {to.gstin}</Tag> : <Tag tone="grey">No GSTIN</Tag>}
        </div>
      ) : null}

      {/*
        * Fifty-five names in a native select, in directory order, with the
        * whole directory loaded to fill it. A list you scroll is not a
        * question you answer -- so it is the same search the wizard's first
        * step asks, and it starts on the person actually holding the thing.
        */}
      {waiting ? (
        <div className="onward-waiting mt-14">
          <span className="line">{pendingOnwardLine(waiting)}</span>
          <span className="acts">
            <PillButton size="sm" href={paths.review(waiting.id)}>
              Open it
            </PillButton>
          </span>
        </div>
      ) : null}

      <PersonPicker
        label="Who owns the booking"
        chosen={
          ownerOther
            ? ownerId
              ? { id: ownerId, name: ownerName ?? '', sub: 'taking it on' }
              : null
            : { id: one.requestorUserId, name: one.requestor, sub: 'holding it now' }
        }
        chosenNote="They own this booking and its reminders."
        onPick={(person) => {
          setOwnerOther(true)
          setOwnerId(person.id)
          setOwnerName(person.displayName)
        }}
        onClear={() => {
          setOwnerOther(true)
          setOwnerId(null)
          setOwnerName(null)
        }}
      />

      {/*
        * The pickup's contact, on the holder's side. It printed the Chennai
        * demo room's Murugan on an onward booking collected in Pune.
        */}
      <Field label="Who hands it over">
        <div className="doc-fields">
          <Input value={handing.name} onChange={(name) => setHanding({ name })} placeholder="Their name" />
          <Input shape="mobile" value={handing.phone} onChange={(phone) => setHanding({ phone })} placeholder="Their mobile" />
          <Input value={handing.email} onChange={(email) => setHanding({ email })} placeholder="Their email, for the docket" />
        </div>
      </Field>

      <Field label="Who receives it there" optional>
        <div className="doc-fields">
          <Input value={contactName} onChange={setContactName} placeholder="Their name" />
          <Input shape="mobile" value={contactPhone} onChange={setContactPhone} placeholder="Their mobile" />
        </div>
      </Field>
      {to && !contactName.trim() ? (
        <div className="chips mt-10">
          <Reveal tone="yellow" icon="bang">
            No name at the gate — the courier asks for nobody
          </Reveal>
        </div>
      ) : null}

      {wanted.length ? (
        <div className="card mt-24">
          <Eyebrow style={{ padding: '16px 20px 4px' }}>Papers for this leg</Eyebrow>
          {wanted.map((paper) => (
            <div className={papers[paper.documentTypeCode] ? 'paper' : 'paper missing'} key={paper.documentTypeCode}>
              <span className="nm">{paper.label}</span>
              {/*
                A file chosen here has not been uploaded yet, so changing it is
                only a matter of choosing another -- but there was no way to,
                and the wrong file stayed until the page was left.
              */}
              {papers[paper.documentTypeCode] ? (
                <span className="acts">
                  <Tag icon="tick">{papers[paper.documentTypeCode]?.name}</Tag>
                  <AttachButton
                    onFile={(file) => setPapers((current) => ({ ...current, [paper.documentTypeCode]: file }))}
                  >
                    Replace
                  </AttachButton>
                </span>
              ) : (
                <AttachButton onFile={(file) => setPapers((current) => ({ ...current, [paper.documentTypeCode]: file }))}>
                  Attach it
                </AttachButton>
              )}
            </div>
          ))}
        </div>
      ) : category ? (
        <div className="chips mt-20">
          <Reveal icon="tick">{category.name} needs no papers on an onward move</Reveal>
        </div>
      ) : null}

      <Field label="A note for the desk" optional>
        <Input multiline value={remarks} onChange={setRemarks} />
      </Field>

      {refusal ? <FieldMsg kind="block" error={refusal} /> : null}

      <div className="foot">
        {isHomeAddress ? (
          <Cta busy={sendHome} onClick={() => void home()}>
            Send it home instead
          </Cta>
        ) : (
          <Cta reason={blocker} busy={raise.running} onClick={() => void send()}>
            Raise the onward move
          </Cta>
        )}
        {!isHomeAddress && !blocker ? (
          <span className="kbd">
            {category?.onwardLegRequiresApproval === false
              ? `Raises a booking on ${one.caseRef}. This purpose needs no approval to move it on.`
              : `Raises a booking on ${one.caseRef} and sends it for approval.`}
          </span>
        ) : null}
      </div>
    </div>
  )
}

