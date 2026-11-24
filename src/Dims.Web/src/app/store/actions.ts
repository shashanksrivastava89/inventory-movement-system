/**
 * Writes, and what they make stale.
 *
 * The reading side of the store is finished; this is the first of the writing
 * side. The rule is the same one `keys.ts` states: nothing fetches outside the
 * store, so nothing writes outside it either — a screen names the act, and
 * what the act invalidates is decided here, next to the keys it invalidates.
 *
 * Screens still call `dims.*` for most mutations. Each one that moves here
 * takes its `invalidate([...])` literal with it, which is the half of a write
 * that is easy to get wrong and impossible to see: a screen that clears
 * `requests:` and forgets `cases:` shows the old number until something else
 * happens to refresh it.
 */

import {
  dims,
  type ApprovalMatrixView,
  type ChaseBoard,
  type MasterEdit,
  type NewUnit,
  type PersonEdit,
  type PersonRow,
  type ProductEdit,
  type RequestEdit,
  type RouteEdit,
  type RoutePreview,
  type UnitAdded,
  type UnitEdit,
} from '../../api/client'
import { AFTER } from './keys'
import { rememberCarriers } from '../../domain/journey/names'
import { invalidate } from '../cache'

/**
 * Throw away drafts that were never sent.
 *
 * Returns how many actually went, because a draft somebody submitted from
 * another tab in the meantime is no longer a draft and the server will refuse
 * it — which is the right answer, and not worth failing the whole act over.
 */
export async function deleteDrafts(ids: readonly string[]): Promise<number> {
  const results = await Promise.all(ids.map((id) => dims.deleteDraft(id).then(() => true, () => false)))
  invalidate(...AFTER.requestWrite)
  return results.filter(Boolean).length
}

/**
 * A new draft from an old request: everything but the instruments, its papers
 * too. Offered on both sides' request pages, and most of all on one that was
 * declined (29-Sep-2026: "Enable Clone request ... Specially when request is
 * turned down by approver").
 */
export async function cloneRequest(id: string): Promise<Awaited<ReturnType<typeof dims.cloneRequest>>> {
  const made = await dims.cloneRequest(id)
  invalidate(...AFTER.requestWrite)
  return made
}

/**
 * The requestor saying they are finished, and where it goes next.
 *
 * Two calls, because ending the demo and raising the trip home are two acts to
 * the API and always were — but one act to the person, which is the whole
 * point of the sheet that calls this. Keeping the pair here means the screen
 * cannot do half of it.
 *
 * Home is the only destination a requestor may choose: it picks no customer,
 * so it is not a routing decision. Anywhere else is Sales Admin's, and the API
 * refuses it for anyone else — so the other answers end the demo and say so in
 * the note.
 */
export async function finishDemo(input: {
  readonly legId: string
  readonly where: 'home' | 'onward' | 'desk'
  readonly note?: string | undefined
  readonly alreadyOut?: boolean | undefined
  /** The day it finished, and the day the engineer took it out, when not today. */
  readonly finishedOn?: string | undefined
  readonly deInstalledOn?: string | undefined
}): Promise<{ engineerAsked: boolean }> {
  /*
   * One call, whatever the answer.
   *
   * "Back to Chennai" used to run the release and then raise the return, so a
   * requestor started a movement by answering a question. They do not: Sales
   * Admin is the central controller and every movement begins there. All three
   * answers now end the demo and say what the holder wants; the note carries
   * it, and the desk raises whichever leg the answer asks for.
   */
  const released = await dims.release(input.legId, input.note, input.alreadyOut, {
    finishedOn: input.finishedOn,
    deInstalledOn: input.deInstalledOn,
  })
  invalidate(...AFTER.legTransition)
  return { engineerAsked: released.deInstallationRequested }
}

/**
 * The one dispatch the holder records: the carrier taking it away again.
 *
 * Out of Chennai is the desk's, because that box leaves a warehouse nobody
 * else is standing in. On the way home the holder watched it go, and recording
 * what you saw is not starting a movement.
 */
export async function recordReturnDispatch(input: {
  readonly legId: string
  readonly at: string
  readonly waybill?: string | undefined
}): Promise<void> {
  await dims.confirmDispatch(input.legId, {
    dispatchConfirmationRef: 'Recorded by the requestor',
    at: input.at,
    ...(input.waybill ? { awbNumber: input.waybill } : {}),
  })
  invalidate(...AFTER.legTransition)
}

/**
 * Booking an engineer, at either end of a demo.
 *
 * One composer — it reads the leg and knows which call it is writing — and two
 * places to record it, because each booking comes back with its own number.
 */
export async function logEngineerCall(input: {
  readonly legId: string
  readonly takingItOut: boolean
  readonly serviceCaseNumber?: string | undefined
}): Promise<void> {
  const body = input.serviceCaseNumber ? { serviceCaseNumber: input.serviceCaseNumber } : {}
  await (input.takingItOut ? dims.logDeInstallCall(input.legId, body) : dims.logServiceCall(input.legId, body))
  invalidate(...AFTER.legTransition)
}

/** The case-log mail as it stands, for the call it is, for the sheet that records it was sent. */
export function engineerCallMail(legId: string, takingItOut: boolean): ReturnType<typeof dims.caseLogEmail> {
  return dims.caseLogEmail(legId, takingItOut ? 'deinstall' : 'install')
}

/** Arrived, on the day it did — and Case Log India's number, where it has come. */
export async function confirmArrival(
  legId: string,
  at: string,
  serviceCaseNumber?: string | undefined,
  /** The engineer has been as well: one sheet, both facts (28-Sep). */
  installedOn?: string | undefined,
): ReturnType<typeof dims.confirmDelivery> {
  const done = await dims.confirmDelivery(legId, at, serviceCaseNumber, installedOn)
  invalidate(...AFTER.legTransition)
  return done
}

/** A chase, recorded on the case: what was asked, of whom, about which movement. */
export async function chaseCase(caseId: string, body: { kind: string; legId?: string }): ReturnType<typeof dims.followUp> {
  const done = await dims.followUp(caseId, body)
  invalidate('cases', 'chase', 'case:')
  return done
}

/** The engineer took it out: recorded against the leg the engineer went to. */
export async function recordDeInstall(legId: string, at?: string): Promise<void> {
  await dims.recordDeInstallation(legId, at)
  invalidate(...AFTER.legTransition)
}

/** A pickup request or a docket sent from Outlook, recorded as sent. */
export async function sentFromOutlook(legId: string, what: 'pickup-request' | 'docket', sentOn?: string): Promise<void> {
  await dims.sentOutside(legId, what, sentOn)
  invalidate(...AFTER.legTransition)
}

/** "It has already gone": the whole movement, recorded after the box left. */
export async function recordAfterTheEvent(
  legId: string,
  body: Parameters<typeof dims.recordGone>[1],
): ReturnType<typeof dims.recordGone> {
  const done = await dims.recordGone(legId, body)
  invalidate(...AFTER.legTransition)
  return done
}

/** The booking, as the carrier answered it: its token and the day it collects. */
export async function recordBooking(input: {
  readonly legId: string
  readonly carrierCode: string
  readonly carrierToken: string
  readonly pickupDate?: string | undefined
}): Promise<void> {
  await dims.bookPickup(input.legId, input.carrierCode, input.carrierToken, undefined, input.pickupDate)
  invalidate(...AFTER.legTransition)
}

/** The number Case Log India gave back, for a call logged without one. */
export async function addCaseNumber(legId: string, serviceCaseNumber: string): ReturnType<typeof dims.addCaseNumber> {
  const done = await dims.addCaseNumber(legId, serviceCaseNumber)
  invalidate(...AFTER.legTransition)
  return done
}

/** The pickup request as the body of a mail, for the desk to paste into one. */
export function pickupRequestMail(legId: string): ReturnType<typeof dims.pickupRequestMail> {
  return dims.pickupRequestMail(legId)
}

/**
 * The pickup request, drawn with the facts the sheet holds: a new version of
 * the form, and the movement's own facts written with it.
 */
export async function drawPickupRequest(
  legId: string,
  facts: Parameters<typeof dims.drawPickupForm>[1],
): ReturnType<typeof dims.drawPickupForm> {
  const drawn = await dims.drawPickupForm(legId, facts)
  invalidate(...AFTER.legTransition)
  return drawn
}

/** The booking, changed before the docket goes. Everything that reads its carrier goes stale. */
export async function changeBooking(
  legId: string,
  body: Parameters<typeof dims.changeBooking>[1],
): ReturnType<typeof dims.changeBooking> {
  const done = await dims.changeBooking(legId, body)
  invalidate(...AFTER.legTransition)
  return done
}

/**
 * The docket as it would go, with the papers ticked — and with the sender's
 * own message when they have written one, rendered by the send's own code.
 */
export function previewDocket(legId: string, attachmentIds: string[], body?: string): ReturnType<typeof dims.previewDocket> {
  return dims.previewDocket(legId, attachmentIds, body)
}

/**
 * A chase as the server would send it — with the line somebody added, when
 * they added one — so a copy for Outlook is what the send itself would say.
 */
/**
 * The papers for one or many movements, as one zip with a manifest: the case
 * page's "every paper" (27-Sep-2026) and the docket history's rows alike.
 */
export function docketBundle(legIds: readonly string[]): ReturnType<typeof dims.docketBundle> {
  return dims.docketBundle([...legIds])
}

export function chaseMail(caseId: string, kind: string, note?: string): ReturnType<typeof dims.chaseEmail> {
  return dims.chaseEmail(caseId, kind, note)
}

// ---- logistics providers -----------------------------------------------------

/**
 * The carriers DIMS can book with.
 *
 * Also where the names come from for the rest of the app: `carrierName` is
 * called from pure functions that draw a rail or a stop detail, and those
 * cannot fetch. Reading the list is what teaches them.
 */
export async function loadCarriers(): Promise<Awaited<ReturnType<typeof dims.carriers>>> {
  const rows = await dims.carriers()
  rememberCarriers(rows)
  return rows
}

/** Every one, retired included, for the screen that edits them. */
export function loadAllCarriers(): ReturnType<typeof dims.allCarriers> {
  return dims.allCarriers()
}

export async function addCarrier(body: { name: string; accountCode?: string }): Promise<void> {
  await dims.addCarrier(body)
  invalidate('carriers', 'reference:carriers')
}

export async function saveCarrier(
  id: string,
  body: { name?: string; accountCode?: string; isActive?: boolean },
): Promise<void> {
  await dims.updateCarrier(id, body)
  invalidate('carriers', 'reference:carriers')
}

/**
 * A correction to one unit of the demo inventory.
 *
 * The catalogue is invalidated with it: a unit's category and what it moves at
 * are read back by the picker, and a row that still says Accessories after
 * somebody has said otherwise is the fault this screen exists to fix.
 */
export async function saveUnit(id: string, body: UnitEdit): Promise<MasterEdit> {
  const done = await dims.editUnit(id, body)
  invalidate('master:assets', 'products')
  return done
}

/** Catalogue numbers DIMS carries, for the Add sheet's picker: fifty at a time, searched. */
export function findProducts(q: string) {
  return dims.master('products', { q })
}

/** A unit DIMS did not have, and a new catalogue number with it where it is the first. */
export async function addUnit(body: NewUnit): Promise<UnitAdded> {
  const done = await dims.addUnit(body)
  invalidate('master:assets', 'master:products', 'products')
  return done
}

/** Off the list: deleted where it was never booked, retired (with a reason) where it was. */
export async function takeUnitOff(id: string, retire: { reason: string } | null): Promise<'deleted' | 'retired'> {
  const done = retire ? await dims.retireUnit(id, retire.reason) : await dims.removeUnit(id)
  invalidate('master:assets', 'products')
  return done.removed
}

/** Saying no to a staged file: nothing it proposed is written. */
export async function discardImport(batchId: string): Promise<void> {
  await dims.discardImport(batchId)
  invalidate('imports')
}

/**
 * Put a paper on a request, or put a different file where one already is.
 *
 * The new one goes up first and the old one comes off afterwards, so an upload
 * that fails leaves the original where it was rather than leaving the row
 * empty. Removing is a soft delete on the server: the bytes and the hash stay,
 * because an auditor asking what was on file when a decision was taken has to
 * be able to see it.
 */
export async function attachPaper(
  requestId: string,
  documentTypeCode: string,
  file: File,
  replacing?: string | null,
): Promise<void> {
  await dims.attach(requestId, documentTypeCode, file)
  if (replacing) await dims.removeAttachment(requestId, replacing)
  invalidate('requests:')
}

/** What taking the last step back would do on this movement, and whether it may. */
/** What going back to each earlier stage of a movement would do, asked when a stop is opened. */
export function loadRollback(legId: string): ReturnType<typeof dims.rollbackPlan> {
  return dims.rollbackPlan(legId)
}

/**
 * Back to an earlier stage of a movement.
 *
 * Everything about a case is downstream of its movement's status — the boards,
 * the clocks, the chase list — so all of it goes stale at once; and going back
 * past an approval moves the booking and the approver's queue too.
 */
export async function rollBack(legId: string, to: string, reason: string): ReturnType<typeof dims.rollBack> {
  const done = await dims.rollBack(legId, to, reason)
  invalidate(...AFTER.legTransition, ...AFTER.decision, 'documents:')
  return done
}

/** The Forward and Return challan series, as Master data shows them. */
export function loadChallanSeries(): ReturnType<typeof dims.challanSeries> {
  return dims.challanSeries()
}

/** What starting a series at a number would do, with the numbers it clashes with named. */
export function previewSeriesStart(
  code: string,
  ask: { startValue: number; prefix: string; sequenceWidth: number },
): ReturnType<typeof dims.previewSeriesStart> {
  return dims.previewSeriesStart(code, ask)
}

/**
 * A series started where the paper stopped.
 *
 * A start that reissued movements changed the challan number every list and
 * paper of theirs shows, so those go stale with it; one that clashed with
 * nothing changed the series alone.
 */
export async function startSeries(
  code: string,
  body: { startValue: number; prefix: string; sequenceWidth: number; voidClashes: boolean; reason: string },
): ReturnType<typeof dims.startSeries> {
  const done = await dims.startSeries(code, body)
  invalidate('challan-series', ...(done.reissued.length ? [...AFTER.legTransition, 'documents:'] : []))
  return done
}

/**
 * An onward booking taken back: a draft is deleted, anything sent is withdrawn.
 * Either way the case offers its ways out again.
 */
export async function withdrawOnward(request: { readonly id: string; readonly status: string }): Promise<void> {
  if (request.status === 'DRAFT') await dims.deleteDraft(request.id)
  else await dims.withdrawRequest(request.id)
  invalidate(...AFTER.legTransition, 'requests', 'approvals')
}

/** One request, fresh: what the onward screen reads back after raising it. */
export function loadRequest(id: string): ReturnType<typeof dims.request> {
  return dims.request(id)
}

/** The states of India, as the GST split reads them. */
export function loadStates(): ReturnType<typeof dims.states> {
  return dims.states()
}

/** A draft's answers written back as each step is left. */
export async function saveDraft(id: string, body: RequestEdit): Promise<void> {
  await dims.editRequest(id, body)
  invalidate('requests', `draft:${id}`)
}

/** Take a paper off a request. */
export async function removePaper(requestId: string, attachmentId: string): Promise<void> {
  await dims.removeAttachment(requestId, attachmentId)
  invalidate('requests:')
}

// ---- the approval matrix's chain ---------------------------------------------

/** Everything a decision on a step makes stale: the queues, the request, the boards. */
const AFTER_A_STEP = ['approvals', 'decided', 'requests', 'request:', 'cases', 'today'] as const

/**
 * Anything that changes an ask for more time. A grant moves the movement's
 * clock and the booking's return-by date, so both of those go too.
 */
const AFTER_MORE_TIME = ['extensions:', 'cases:', 'request:', 'requests:', 'chase', 'today'] as const

/** More time on an overrun demo, asked for with a date and a reason. */
export async function askForMoreTime(
  legId: string,
  body: { askedTo: string; reason: string },
): Promise<Awaited<ReturnType<typeof dims.askForMoreTime>>> {
  const done = await dims.askForMoreTime(legId, body)
  invalidate(...AFTER_MORE_TIME)
  return done
}

/** Granted or refused, by the person the matrix names. A refusal says why. */
export async function decideMoreTime(
  id: string,
  decision: 'GRANT' | 'REFUSE',
  note?: string,
): Promise<Awaited<ReturnType<typeof dims.decideExtension>>> {
  const done = await dims.decideExtension(id, decision, note)
  invalidate(...AFTER_MORE_TIME)
  return done
}

/** Taken back by whoever asked, the person it is for, or the desk. */
export async function withdrawMoreTime(id: string): Promise<Awaited<ReturnType<typeof dims.withdrawExtension>>> {
  const done = await dims.withdrawExtension(id)
  invalidate(...AFTER_MORE_TIME)
  return done
}

/**
 * A decision on a step: an approval given or refused, a cross-check passed
 * on, or any of them sent back. Which a step takes is the server's to say.
 */
export async function decideStep(
  taskId: string,
  decision: 'APPROVE' | 'REJECT' | 'PASS' | 'SEND_BACK',
  reason?: string,
): Promise<Awaited<ReturnType<typeof dims.decide>>> {
  const done = await dims.decide(taskId, decision, reason)
  invalidate(...AFTER_A_STEP)
  return done
}

/** The FAS reviewer's correction, kept as one on the request. */
export async function correctRequest(requestId: string, edit: RequestEdit): Promise<void> {
  await dims.editRequest(requestId, edit)
  invalidate('request:', 'requests', 'approvals')
}

/** The reviewer putting the request back the way it was when they got it. */
export async function discardCorrections(requestId: string): Promise<void> {
  await dims.discardCorrections(requestId)
  invalidate('request:', 'requests', 'approvals')
}

/**
 * Answering a send-back: the change, then the resend with a note of what
 * changed — two calls, one act, so the screen cannot do half of it.
 */
export async function sendAgain(requestId: string, edit: RequestEdit, changeNote: string): Promise<void> {
  if (Object.keys(edit).length) await dims.editRequest(requestId, edit)
  await dims.submitRequest(requestId, changeNote)
  invalidate(...AFTER_A_STEP)
}

/** The desk sending a request back instead of passing it or declining it. */
export async function sendBackFromDesk(requestId: string, reason: string): Promise<void> {
  await dims.sendBackRequest(requestId, reason)
  invalidate(...AFTER_A_STEP)
}

/** Who sending would reach, before anybody presses Send. */
export function previewRoute(body: Parameters<typeof dims.routePreview>[0]): Promise<RoutePreview> {
  return dims.routePreview(body)
}

/** Everybody with an account, their roles and their routes. */
export function loadUsers(): Promise<PersonRow[]> {
  return dims.adminUsers()
}

/**
 * One save in User Management: the person, then each of their routes that
 * moved.
 *
 * Several calls, one act — the same shape as the inventory sheet's two
 * PATCHes. Who approves a request is read by the request screens too, so
 * they go stale with it.
 */
export async function savePerson(
  id: string,
  person: PersonEdit,
  routes: readonly { readonly id: string; readonly edit: RouteEdit }[],
): Promise<void> {
  if (Object.keys(person).length) await dims.editUser(id, person)
  for (const route of routes) await dims.editRoute(route.id, route.edit)
  invalidate('admin-users', 'requests:')
}

/** Somebody new, with a name guessed from their address unless one is given. */
export async function addPerson(body: {
  email: string
  displayName?: string
  roles?: string[]
}): Promise<{ displayName: string }> {
  const done = await dims.addUser(body)
  invalidate('admin-users')
  return done
}

/** A correction to one catalogue number. Its rates reach every unit of it. */
export async function saveProduct(id: string, body: ProductEdit): Promise<MasterEdit> {
  const done = await dims.editProduct(id, body)
  invalidate('master:products', 'master:assets', 'products')
  return done
}

// ---- the approval matrix, and the group mailboxes it names ---------------------

/** Every lane of the matrix, with the file it came from. */
export function loadMatrix(): Promise<ApprovalMatrixView> {
  return dims.approvalMatrix()
}

/** Where the matrix names somebody, lane by lane. */
export function matrixNamed(userId: string): ReturnType<typeof dims.matrixNamed> {
  return dims.matrixNamed(userId)
}

/**
 * Somebody leaves, somebody takes over: every lane at once. The preview says
 * how many places without changing any.
 */
export async function replaceInMatrix(body: {
  fromUserId: string
  toUserId: string
  preview?: boolean
}): Promise<{ replaced: number; lanes: number; from: string; to: string }> {
  const done = await dims.replaceInMatrix(body)
  if (!body.preview) invalidate('approval-matrix', 'admin-users', 'requests:')
  return done
}

/** One lane, corrected: only the columns that moved. */
export async function saveLane(id: string, edit: RouteEdit): Promise<void> {
  await dims.editRoute(id, edit)
  invalidate('approval-matrix', 'admin-users', 'requests:')
}

/** A new lane for a requester, without a new file. */
export async function addLane(body: Parameters<typeof dims.addRoute>[0]): Promise<void> {
  await dims.addRoute(body)
  invalidate('approval-matrix', 'admin-users')
}

/** Somebody who reads a group mailbox, and so acts for it. */
export async function addGroupMember(groupId: string, userId: string): Promise<void> {
  await dims.addMember(groupId, userId)
  invalidate('admin-users', 'approval-matrix')
}

export async function removeGroupMember(groupId: string, memberId: string): Promise<void> {
  await dims.removeMember(groupId, memberId)
  invalidate('admin-users', 'approval-matrix')
}

/** Ask the directory who is in a group. Refused, in words, until Graph is connected. */
export async function syncGroup(groupId: string): Promise<{ said: string; added: number; removed: number }> {
  const done = await dims.syncMembers(groupId)
  invalidate('admin-users')
  return done
}

/** Mark an account as a group mailbox, or as a person again. */
export async function markGroup(id: string, isGroup: boolean): Promise<void> {
  await dims.editUser(id, { isGroup })
  invalidate('admin-users', 'approval-matrix')
}

/** A new group mailbox: an address nobody signs in as, and the role its members get. */
export async function addGroup(body: { email: string; displayName: string; roles: string[] }): Promise<{ id: string }> {
  const done = await dims.addUser({ ...body, isGroup: true })
  invalidate('admin-users')
  return done
}

/** The chase board with every case still out, the ones on track included. */
export function loadChaseEverything(): Promise<ChaseBoard> {
  return dims.chaseEverything()
}
