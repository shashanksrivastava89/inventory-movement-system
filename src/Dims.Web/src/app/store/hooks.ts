/**
 * Asking for one thing.
 *
 * Five screens loaded the whole case list to render a single row — `Case`,
 * `Move`, `OnwardMove`, `Request` and `Approval` — and it was not carelessness.
 * `GET /cases/:id` answered a narrower shape than `GET /cases` did, and
 * `GET /legs/:id` did not exist, so the list was the only endpoint that
 * carried what those pages needed. Both are fixed on the server; these are the
 * hooks that take advantage of it.
 *
 * The saving is not subtle. The case list is 46 KB at eighteen cases and grows
 * with the database; one case is about two.
 */

import {
  dims,
  type CaseDetail,
  type CaseLegDetail,
  type DecidedRow,
  type ExtensionView,
  type HistoryLine,
  type RequestDetail,
} from '../../api/client'
import { useResource, type Resource } from '../cache'
import { KEYS } from './keys'

/** One case, with everything a case page needs and nothing it does not. */
export function useCase(caseId: string | null): Resource<CaseDetail> {
  return useResource(caseId ? KEYS.case(caseId) : null, () => dims.case(caseId ?? ''))
}

/** What happened on a case, newest first: its events and every field somebody changed. */
export function useCaseHistory(caseId: string | null): Resource<HistoryLine[]> {
  return useResource(caseId ? KEYS.caseHistory(caseId) : null, () => dims.caseHistory(caseId ?? ''))
}

export interface LegAndCase {
  readonly case: CaseDetail
  readonly leg: CaseLegDetail
}

/**
 * One movement, and the case around it.
 *
 * Both, from one request, because every screen that wants a movement also
 * wants its clocks and its instrument — and two round trips to render one page
 * is what this replaces.
 */
export function useLeg(legId: string | null): Resource<LegAndCase> {
  return useResource(legId ? KEYS.leg(legId) : null, () => dims.leg(legId ?? ''))
}

/** More time waiting on this person to decide. */
export function useExtensions(when = true): Resource<ExtensionView[]> {
  return useResource(when ? KEYS.extensions() : null, () => dims.extensions())
}

/** More time this person has granted or refused. */
export function useExtensionsDecided(when = true): Resource<ExtensionView[]> {
  return useResource(when ? KEYS.extensionsDecided() : null, () => dims.extensionsDecided())
}

/** One ask for more time. */
export function useExtension(id: string | null): Resource<ExtensionView> {
  return useResource(id ? KEYS.extension(id) : null, () => dims.extension(id ?? ''))
}

/** One decision this person took, opened again from Decided. */
export function useDecision(id: string | null): Resource<DecidedRow> {
  return useResource(id ? KEYS.decision(id) : null, () => dims.decision(id ?? ''))
}

/** One booking, as a record reads it. */
export function useRequest(id: string | null): Resource<RequestDetail> {
  return useResource(id ? KEYS.request(id) : null, () => dims.request(id ?? ''))
}
