/**
 * One instrument, the whole way round, against a running API.
 *
 * Chennai → customer A → *released* → onward to customer B → released again →
 * home → GRN → closed. Every call is the call the screen makes, with the same
 * dev-user header the persona switcher sets, so a step that the UI cannot do is
 * a step this cannot do either.
 *
 * It exists for two reasons. The first is the one it was asked for: somebody
 * wants to sit in front of the product and see a case that has actually been
 * everywhere, as the requestor, the approver and the desk. The second is that
 * writing it is how you find out which parts of the journey the API makes hard
 * — every `friction()` line below is a place a person would have had to guess.
 *
 * It writes to whatever database the API is pointed at. On the development
 * database that means real cases and real challan numbers out of the statutory
 * series, which is the point: the screens have to have something to show.
 *
 *   node --experimental-strip-types scripts/simulate.ts            (localhost:3001)
 *   BASE=http://127.0.0.1:3001 npx tsx scripts/simulate.ts
 *   npx tsx scripts/simulate.ts --matrix      the business's approval matrix
 *
 * `--matrix` turns the approval matrix on for the run, as IT would; without it
 * the run turns it off. Either way it is put back as it was found. The matrix
 * booking is Jairaj Ware's — the demo cast is off the matrix on purpose, and
 * an off-matrix requester cannot submit under it — so each booking goes to his
 * FAS reviewer, the desk and his Sales Manager, and the onward one skips the
 * desk's own check because the desk raised it.
 */

const BASE = process.env.BASE ?? 'http://127.0.0.1:3001'
const MATRIX = process.argv.includes('--matrix')

const REQUESTOR = MATRIX ? 'jairaj_ware@example.com' : 'arjun.pike@example.com'
const DESK = 'jorja_dornan@example.com'
const IT = 'shashank_srivastava@example.com'

interface Json {
  [key: string]: unknown
}

const notes: string[] = []
/** Somewhere a person would have had to guess. Collected, printed at the end. */
function friction(what: string): void {
  notes.push(what)
  console.log(`      ~ ${what}`)
}

let stepNo = 0
function say(what: string): void {
  stepNo += 1
  console.log(`\n${String(stepNo).padStart(2, '0')}  ${what}`)
}

async function call<T>(as: string, method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${BASE}/api${path}`, {
    method,
    headers: {
      'x-dims-dev-user': as,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  const parsed: unknown = text ? JSON.parse(text) : null
  if (!response.ok) {
    const detail = parsed as { message?: string; code?: string } | null
    throw new Error(`${method} ${path} -> ${response.status} ${detail?.code ?? ''} ${detail?.message ?? text}`)
  }
  return parsed as T
}

const get = <T>(as: string, path: string) => call<T>(as, 'GET', path)
const post = <T>(as: string, path: string, body?: unknown) => call<T>(as, 'POST', path, body ?? {})

/** Whoever a step names, by address — the first of a pool is enough to act. */
async function emailOf(names: string | null): Promise<string> {
  const first = (names ?? '').split(' or ')[0]?.trim() ?? ''
  const people = await get<{ displayName: string; email: string }[]>(DESK, `/reference/people?q=${encodeURIComponent(first)}`)
  const found = people.find((one) => one.displayName === first)?.email
  if (!found) throw new Error(`Nobody called ${first || '(nobody)'} to act.`)
  return found
}

interface StepNow {
  taskId: string
  level: string
  names: string | null
}

/**
 * A sent booking, moved through whichever step it is waiting on until it is
 * approved: the FAS cross-check, the desk's review, the manager. The same loop
 * serves both roads — with the matrix off a booking simply has no review step.
 */
async function throughTheChain(requestId: string, deskReview: () => Promise<void>): Promise<string | null> {
  let approver: string | null = null
  for (let guard = 0; guard < 6; guard += 1) {
    const now = await get<{ status: string; currentStep: StepNow | null }>(DESK, `/requests/${requestId}`)
    if (now.status === 'APPROVED' || now.status === 'FULFILLED') return approver
    if (now.status === 'IN_REVIEW' && now.currentStep) {
      const reviewer = await emailOf(now.currentStep.names)
      say(`${now.currentStep.names} passes the FAS cross-check on to the desk`)
      await post(reviewer, `/approvals/${now.currentStep.taskId}/decide`, { decision: 'PASS' })
    } else if (now.status === 'SUBMITTED') {
      await deskReview()
    } else if (now.status === 'PENDING_APPROVAL' && now.currentStep) {
      approver = await emailOf(now.currentStep.names)
      say(`${now.currentStep.names} approves`)
      await post(approver, `/approvals/${now.currentStep.taskId}/decide`, { decision: 'APPROVE', reason: 'Simulated' })
    } else {
      throw new Error(`The booking is ${now.status}, and nobody in particular has it.`)
    }
  }
  throw new Error('The booking went round six times without being approved.')
}

/** A paper, because most gates in this product are a paper somebody owes. */
async function attach(as: string, path: string, code: string, name: string): Promise<void> {
  const form = new FormData()
  form.append('documentTypeCode', code)
  form.append('file', new Blob([`%PDF-1.4 simulated ${name}`], { type: 'application/pdf' }), name)
  const response = await fetch(`${BASE}/api${path}`, {
    method: 'POST',
    headers: { 'x-dims-dev-user': as },
    body: form,
  })
  if (!response.ok) throw new Error(`attach ${code} -> ${response.status} ${await response.text()}`)
}

const day = (offset: number): string => {
  const at = new Date()
  at.setUTCDate(at.getUTCDate() + offset)
  return at.toISOString().slice(0, 10)
}

// ---------------------------------------------------------------------------

interface Pickup {
  key: string
  label: string
  city: string
  addressLines: string | null
  free: number
  slots: { slotId: string }[]
}
interface Product {
  id: string
  catalogueNumber: string
  description: string
  pickups: Pickup[]
}
interface Customer {
  id: string
  name: string
  city: string | null
  stateCode: string | null
  pincode: string | null
  addressLines: string | null
  gstin: string | null
}
interface LegView {
  id: string
  direction: string
  status: string
  challanNumber: string | null
  ewayBillRequired: boolean
  from: string | null
  fromCity: string | null
  to: string
  toCity: string | null
}
interface CaseView {
  id: string
  caseRef: string
  status: string
  legs: LegView[]
}

async function caseOf(id: string): Promise<CaseView> {
  return get<CaseView>(DESK, `/cases/${id}`)
}

const liveLeg = (one: CaseView): LegView => one.legs[one.legs.length - 1] as LegView

async function statesList(): Promise<{ code: string; name: string }[]> {
  return get<{ code: string; name: string }[]>(DESK, '/reference/states')
}

/** The whole desk half of a forward or onward movement, up to dispatched. */
async function shipIt(legId: string, what: string): Promise<void> {
  say(`Sales Admin books the pickup for ${what}`)
  await post(DESK, `/legs/${legId}/pickup-form`, {
    boxCount: 2,
    approxWeightKg: 18,
    dispatchMode: 'ROAD',
    pickupContactName: 'Murugan',
    pickupContactPhone: '9876500011',
  })
  await post(DESK, `/legs/${legId}/pickup`, { carrierCode: 'BLUEDART', carrierToken: `SIM${Date.now() % 100000}` })

  const leg = await get<LegView & { ewayBillRequired: boolean }>(DESK, `/legs/${legId}`).catch(() => null)
  const needsEway = leg ? (leg as unknown as { leg: LegView }).leg?.ewayBillRequired : false
  if (needsEway) {
    say('… and records the e-way bill with its paper, because the consignment is over the threshold')
    const form = new FormData()
    form.append('ewayBillNumber', `9${Date.now()}`.slice(0, 12))
    form.append('file', new Blob(['%PDF-1.4 simulated e-way bill'], { type: 'application/pdf' }), 'eway-bill.pdf')
    const response = await fetch(`${BASE}/api/legs/${legId}/eway-bill`, {
      method: 'POST',
      headers: { 'x-dims-dev-user': DESK },
      body: form,
    })
    if (!response.ok) throw new Error(`eway-bill -> ${response.status} ${await response.text()}`)
  }

  say('Sales Admin files the waybill slip and sends the docket')
  // The slip goes in the envelope: a GRN at Chennai is refused on a movement that never filed one.
  await attach(DESK, `/legs/${legId}/attachments`, 'WAYBILL_SLIP', 'bluedart-waybill.pdf')
  const preview = await post<{ attachments?: { id: string }[] }>(DESK, `/legs/${legId}/docket/preview`, {})
  const ids = (preview.attachments ?? []).map((one) => one.id)
  await post(DESK, `/legs/${legId}/docket`, { attachmentIds: ids, acknowledge: ['EWAY_COPY_MISSING'] })

  say('Sales Admin records the dispatch')
  await post(DESK, `/legs/${legId}/dispatch`, {})
}

async function main(): Promise<void> {
  console.log(
    `\nDIMS — one instrument, the whole way round${MATRIX ? ', by the business matrix' : ''}.  ${BASE}\n${'='.repeat(64)}`,
  )
  // The switch is IT's; the run sets the one it needs and puts it back as it found it.
  const settings = await get<{ approvalChain?: boolean }>(IT, '/reference/settings')
  const before = settings.approvalChain === true
  if (before !== MATRIX) {
    say(`IT turns ${MATRIX ? 'on' : 'off'} approval by the business matrix for the run`)
    await post(IT, '/admin/settings', { key: 'APPROVAL_CHAIN', value: MATRIX ? 'true' : 'false' })
  }
  try {
    await journey()
  } finally {
    if (before !== MATRIX) {
      await post(IT, '/admin/settings', { key: 'APPROVAL_CHAIN', value: before ? 'true' : 'false' })
      console.log(`  Approval by the business matrix is back to ${before ? 'on' : 'off'}.`)
    }
  }
}

async function journey(): Promise<void> {
  /*
   * Anything a previous run left holding a unit.
   *
   * A booking that reached review has reserved its instrument, and a second
   * run of this cannot have it -- "First come, first served", which is the
   * rule working. Withdrawing frees it, and withdrawal is a real transition
   * rather than a database edit, so the cleanup exercises the product too.
   */
  say('Clear anything an earlier run left behind')
  const live = await get<{ id: string; requestRef: string; status: string; remarks: string | null }[]>(
    DESK,
    '/requests?status=live',
  )
  for (const stale of live.filter((one) => (one.remarks ?? '').startsWith('Simulated'))) {
    // Only what can still be withdrawn: an approved booking has a case, and stays.
    const gone = await post(DESK, `/requests/${stale.id}/withdraw`).then(() => true, () => false)
    if (gone) console.log(`    withdrew ${stale.requestRef} (${stale.status})`)
  }

  // ---- something free, in more than one place if there is one ---------------
  say('Find an instrument that is free in more than one place')
  const catalogue = await get<{ rows?: Product[] } | Product[]>(REQUESTOR, '/products')
  const products = Array.isArray(catalogue) ? catalogue : (catalogue.rows ?? [])
  const twoPlaces = products.filter((one) => one.pickups.filter((p) => p.free > 0).length > 1)
  const product = twoPlaces[0] ?? products.find((one) => one.pickups.some((p) => p.free > 0))
  if (!product) {
    console.log(`    ${products.length} products, none free anywhere right now.`)
    throw new Error('The simulation needs an instrument that is free.')
  }
  if (!twoPlaces.length) {
    friction('Nothing is free in two places right now, so the desk keeps the collection point it was booked at.')
  }
  const places = product.pickups.filter((one) => one.free > 0)
  console.log(`    ${product.description} (${product.catalogueNumber})`)
  for (const one of places) console.log(`      · ${one.free} free at ${one.label}`)

  // ---- two customers to visit ---------------------------------------------
  const found = await get<Customer[]>(REQUESTOR, '/customers?q=institute')
  const withCity = found.filter((one) => one.city && one.stateCode && one.city.toUpperCase() !== 'INDIA')
  const first = withCity[0]
  const second = withCity.find((one) => one.city !== first?.city)
  if (!first || !second) throw new Error('Need two customers in different cities.')
  const states = await statesList()
  const stateName = (code: string | null) => states.find((one) => one.code === code)?.name ?? ''

  // ---- 1. the requestor raises it -----------------------------------------
  say(`${REQUESTOR} raises a booking for ${first.name}, ${first.city}`)
  const shipToA = await post<{ id: string }>(REQUESTOR, '/customers/ship-to', {
    customerId: first.id,
    partyType: 'Customer',
    name: first.name,
    addressLines: first.addressLines ?? first.city,
    city: first.city,
    state: stateName(first.stateCode),
    pincode: first.pincode,
    gstin: first.gstin,
    contactName: 'Katie Gorman',
    contactPhone: '9876500022',
  })

  const nearest = places[0] as Pickup
  const other = places[1] ?? null
  const created = await post<{ id: string; requestRef: string }>(REQUESTOR, '/requests', {
    categoryCode: 'A',
    division: 'LSG',
    requestingFunction: 'Sales',
    customerId: first.id,
    shipToAddressId: shipToA.id,
    shipToPartyType: 'Customer',
    demoDate: day(7),
    expectedReturnDate: day(45),
    remarks: 'Simulated end-to-end run',
    lines: [{ productId: product.id, quantityRequested: 1, preferredAssetId: nearest.slots[0]?.slotId }],
  })
  console.log(`    ${created.requestRef} — collecting from ${nearest.label}`)

  say('… attaches the two papers the purpose asks for, and sends it')
  const detail = await get<{ missingDocuments: { documentTypeCode: string }[] }>(REQUESTOR, `/requests/${created.id}`)
  for (const owed of detail.missingDocuments) {
    await attach(REQUESTOR, `/requests/${created.id}/attachments`, owed.documentTypeCode, `sim-${owed.documentTypeCode.toLowerCase()}.pdf`)
  }
  await post(REQUESTOR, `/requests/${created.id}/submit`)

  // ---- 2 and 3. checked, and decided -------------------------------------
  const approverEmail = await throughTheChain(created.id, async () => {
    say(other ? 'Sales Admin reviews it, and collects it from the other place instead' : 'Sales Admin reviews it')
    const panel = await get<{
      lines: { lineId: string; catalogueNumber: string; unit: { assetId: string } | null; master: { hsnCode: string | null; gstRate: string | null } }[]
    }>(DESK, `/requests/${created.id}/review-panel`)
    const papers = await get<{ attachments: { id: string }[] }>(DESK, `/requests/${created.id}`)
    const line = panel.lines[0]
    if (!line) throw new Error('The review panel has no lines.')

    const swapTo = other?.slots[0]?.slotId ?? null
    await post(DESK, `/requests/${created.id}/review`, {
      decision: 'PASS',
      validatedDocumentIds: papers.attachments.map((one) => one.id),
      ...(swapTo ? { swaps: [{ lineId: line.lineId, assetId: swapTo }] } : {}),
      rates: line.master.hsnCode && line.master.gstRate ? [] : [{ lineId: line.lineId, hsnCode: '90275090', gstRate: 18, reason: 'Master has no HSN for this catalogue number' }],
      pickup: { boxCount: 2, approxWeightKg: 18, dispatchMode: 'ROAD', pickupContactName: 'Murugan', pickupContactPhone: '9876500011' },
    })
    if (other) console.log(`    moved to ${other.label}`)
  })
  if (!approverEmail) throw new Error('The booking was approved without anybody approving it.')

  const afterApproval = await get<{ demoCaseId: string; caseRef: string }>(DESK, `/requests/${created.id}`)
  const caseId = afterApproval.demoCaseId
  let one = await caseOf(caseId)
  console.log(`    ${one.caseRef} · ${liveLeg(one).challanNumber} · ${liveLeg(one).fromCity} -> ${liveLeg(one).toCity}`)

  /*
   * Whose case this turned out to be.
   *
   * Booking a unit that is standing in the field does not start a case: it
   * adds an onward leg to the case that unit is already on, which belongs to
   * whoever holds it. The requestor who raised the booking is then not the
   * holder, and the API refuses their `deliver` with NOT_YOUR_CASE. Nothing on
   * the catalogue row or the review screen says this is about to happen.
   */
  const holder = await get<{ requestor: string; requestorEmail?: string; requestorUserId: string }>(DESK, `/cases/${caseId}`)
  const holderEmail = holder.requestorEmail ?? REQUESTOR
  if (holder.requestorEmail && holder.requestorEmail !== REQUESTOR) {
    friction(
      `Booking the unit at ${(other ?? nearest).city} joined ${holder.requestor}'s open case rather than starting one. ` +
        'The requestor who raised it cannot confirm the delivery, and nothing warned them.',
    )
  }

  // ---- 4. out of the door ---------------------------------------------------
  await shipIt(liveLeg(one).id, `${one.caseRef}`)

  // ---- 5. the requestor receives and installs -------------------------------
  say('The requestor confirms it arrived, and records the installation')
  const forwardLeg = liveLeg(await caseOf(caseId)).id
  await post(holderEmail, `/legs/${forwardLeg}/deliver`, { at: new Date().toISOString() })
  await post(holderEmail, `/legs/${forwardLeg}/install`, {})

  // ---- 6. finished with it --------------------------------------------------
  say('The requestor is finished with it — released, still standing at the customer')
  await post(holderEmail, `/legs/${forwardLeg}/release`, { note: 'Simulated: demo finished' })

  // ---- 7. onward, to a second customer --------------------------------------
  say(`Sales Admin sends it on to ${second.name}, ${second.city}`)
  const shipToB = await post<{ id: string }>(DESK, '/customers/ship-to', {
    customerId: second.id,
    partyType: 'Customer',
    name: second.name,
    addressLines: second.addressLines ?? second.city,
    city: second.city,
    state: stateName(second.stateCode),
    pincode: second.pincode,
    gstin: second.gstin,
    contactName: 'Katie Ganly',
    contactPhone: '9876500033',
  })
  const onward = await post<{ id: string; requestRef: string }>(DESK, '/requests', {
    demoCaseId: caseId,
    categoryCode: 'A',
    division: 'LSG',
    requestingFunction: 'Sales',
    customerId: second.id,
    shipToAddressId: shipToB.id,
    shipToPartyType: 'Customer',
    // The holder owns the move on, never whichever desk typed it.
    requestorUserId: holder.requestorUserId,
    demoDate: day(14),
    expectedReturnDate: day(60),
    remarks: 'Simulated onward leg',
    lines: [{ productId: product.id, quantityRequested: 1 }],
  })
  console.log(`    ${onward.requestRef}`)

  const onwardDetail = await get<{ missingDocuments: { documentTypeCode: string }[] }>(DESK, `/requests/${onward.id}`)
  for (const owed of onwardDetail.missingDocuments) {
    await attach(DESK, `/requests/${onward.id}/attachments`, owed.documentTypeCode, `sim-onward-${owed.documentTypeCode.toLowerCase()}.pdf`)
  }
  await post(DESK, `/requests/${onward.id}/submit`)

  const onwardApprover = await throughTheChain(onward.id, async () => {
    say('Sales Admin reviews the onward booking')
    const onwardPanel = await get<{ lines: { lineId: string; master: { hsnCode: string | null; gstRate: string | null } }[] }>(
      DESK,
      `/requests/${onward.id}/review-panel`,
    )
    const onwardPapers = await get<{ attachments: { id: string }[] }>(DESK, `/requests/${onward.id}`)
    const onwardLine = onwardPanel.lines[0]
    await post(DESK, `/requests/${onward.id}/review`, {
      decision: 'PASS',
      validatedDocumentIds: onwardPapers.attachments.map((paper) => paper.id),
      ...(onwardLine && !(onwardLine.master.hsnCode && onwardLine.master.gstRate)
        ? { rates: [{ lineId: onwardLine.lineId, hsnCode: '90275090', gstRate: 18, reason: 'Master has no HSN' }] }
        : {}),
      pickup: { boxCount: 2, approxWeightKg: 18, dispatchMode: 'ROAD', pickupContactName: 'Katie Gorman', pickupContactPhone: '9876500022' },
    })
  })
  if (!onwardApprover) friction('The onward leg did not raise an approval task — this purpose waives approval on an onward move.')

  one = await caseOf(caseId)
  const onwardLeg = liveLeg(one)
  if (onwardLeg.id === forwardLeg) throw new Error('The onward booking did not open a movement.')
  console.log(`    ${onwardLeg.challanNumber} · ${onwardLeg.fromCity} -> ${onwardLeg.toCity}`)
  await shipIt(onwardLeg.id, `${one.caseRef} onward`)

  say('The second customer receives it and it is installed')
  await post(DESK, `/legs/${onwardLeg.id}/deliver`, { at: new Date().toISOString() })
  await post(DESK, `/legs/${onwardLeg.id}/install`, {})

  // ---- 8. home ---------------------------------------------------------------
  say('Released again, and the return is raised')
  await post(DESK, `/legs/${onwardLeg.id}/release`, { note: 'Simulated: second demo finished' })
  await post(DESK, `/legs/${onwardLeg.id}/de-install`, {})
  await post(DESK, `/legs/${onwardLeg.id}/request-return`)

  one = await caseOf(caseId)
  const returnLeg = liveLeg(one)
  /*
   * What the purpose wants before the trip home, asked of the case — which
   * is where the answer lives: the engineer's report arrives against the
   * movement the engineer visited, and the return challan wants it wherever
   * it hangs.
   */
  const owedBack = await get<{ returnDocumentsMissing: { documentTypeCode: string }[] }>(DESK, `/cases/${caseId}`)
  for (const owed of owedBack.returnDocumentsMissing) {
    await attach(DESK, `/legs/${returnLeg.id}/attachments`, owed.documentTypeCode, `sim-return-${owed.documentTypeCode.toLowerCase()}.pdf`)
  }

  say('Sales Admin draws the return challan and ships it home')
  const fresh = liveLeg(await caseOf(caseId))
  if (!fresh.challanNumber) await post(DESK, `/legs/${fresh.id}/return-challan`)
  await shipIt(fresh.id, 'the trip home')

  say('Chennai receives it, and the case closes')
  await post(DESK, `/legs/${fresh.id}/grn`, {
    grnEvidenceRef: `SIM-GRN-${Date.now() % 100000}`,
    grnVerificationResult: 'OK',
  })
  // The GRN closes what it can; the close is for a case it had to leave open.
  if ((await caseOf(caseId)).status !== 'CLOSED') await post(DESK, `/cases/${caseId}/close`)

  // ---- what to look at -------------------------------------------------------
  one = await caseOf(caseId)
  console.log(`\n${'='.repeat(64)}\n  ${one.caseRef} — ${one.status}, ${one.legs.length} movements\n`)
  for (const leg of one.legs) {
    console.log(`    ${leg.direction.padEnd(7)} ${String(leg.challanNumber).padEnd(14)} ${leg.fromCity} -> ${leg.toCity}  (${leg.status})`)
  }
  console.log(`\n  Open it:`)
  console.log(`    Sales Admin  /cases/${caseId}?devUser=${DESK}`)
  console.log(`    Requestor    /requests/${created.id}?devUser=${REQUESTOR}`)
  console.log(`    Approver     /approvals?devUser=${approverEmail}`)
  if (notes.length) {
    console.log(`\n  Friction, ${notes.length}:`)
    for (const note of notes) console.log(`    · ${note}`)
  }
  console.log('')
}

main().catch((error: unknown) => {
  console.error('\n  stopped:', error instanceof Error ? error.message : error)
  if (notes.length) {
    console.error('\n  friction up to here:')
    for (const note of notes) console.error(`    · ${note}`)
  }
  process.exitCode = 1
})
