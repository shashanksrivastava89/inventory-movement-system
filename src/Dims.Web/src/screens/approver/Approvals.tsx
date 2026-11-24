/**
 * What is waiting on an approver — as a grid (note 3).
 *
 * The screen this replaced first was three columns wide: a queue, a mock of
 * the email, and a drawn picture of a phone with the real decision inside it.
 * An approver decides from a phone, so the decision is the screen and this is
 * only the way in: every request to cross-check or approve and every ask for
 * more time, longest waiting first, a row that opens where the deciding is
 * done. What they have decided is the same grid on Decided.
 *
 * The email carries a request id rather than a task id, so `?request=` is
 * resolved here and the address corrected in place. A person following a link
 * from their inbox lands on the decision, not on the queue.
 */

import { useEffect } from 'react'
import { useApprovals } from '../../app/cache'
import { useExtensions } from '../../app/store/hooks'
import { useSession } from '../../app/session'
import { navigate, useRoute } from '../../app/router'
import { paths } from '../../app/routes'
import {
  approvalsHeading,
  approvalsSub,
  ASKED_KINDS,
  taskForRequest,
  waitingItems,
  waitingOrder,
  type ApproverItem,
} from '../../domain/approvals'
import { choicesOf } from '../../domain/sort'
import { Buckets, Page, useOpenBucket, type BucketSpec, type GridFilter } from '../../ui'
import { ApproverGrid } from './ApproverGrid'

export function Approvals() {
  const route = useRoute()
  const session = useSession()
  const tasks = useApprovals()
  // More time on an overrun demo: an approver's to decide, never a cross-checker's.
  const moreTime = useExtensions(session.persona === 'approver')
  const asks = moreTime.data ?? []

  const waiting = tasks.data
  const wanted = route.query.get('request')
  useEffect(() => {
    if (!wanted || !waiting) return
    const found = taskForRequest(waiting, wanted)
    if (found) navigate(paths.approval(found.taskId), { replace: true })
  }, [wanted, waiting])

  const rows = waitingItems(waiting ?? [], asks)
  const loading = tasks.loading && !rows.length
  const [kind, toggle] = useOpenBucket(null, 'kind')

  /*
   * A cross-check and an ask for more time exist only behind the approval
   * matrix (APPROVAL_CHAIN). With it off their tiles went on saying "Nothing to
   * cross-check" to an approver whose business has not decided on the FAS
   * review (28-Sep-2026), so each shows only while the switch is on or
   * something is actually waiting under it -- a request raised while it was on
   * keeps its road. A cross-checker is never asked for more time.
   */
  const chainOn = session.settings?.approvalChain ?? false
  const waitingOf = (kind: ApproverItem['kind']) => rows.filter((row) => row.kind === kind).length
  const kinds = ASKED_KINDS.filter((one) => {
    if (one.value === 'MORE_TIME') return session.persona === 'approver' && (chainOn || waitingOf('MORE_TIME') > 0)
    if (one.value === 'REVIEW') return chainOn || waitingOf('REVIEW') > 0
    return true
  })
  const tiles: BucketSpec[] = kinds.map((one) => {
    const n = rows.filter((row) => row.kind === one.value).length
    return {
      key: one.value,
      n: loading ? '—' : n,
      title: one.label,
      tone: one.tone,
      icon: one.icon,
      detail: loading ? '' : n ? oldestWaiting(rows.filter((row) => row.kind === one.value)) : one.none,
    }
  })

  const filters: GridFilter<ApproverItem>[] = [
    {
      key: 'kind',
      label: 'Asked',
      hidden: true,
      options: ASKED_KINDS.map((one) => ({ value: one.value, label: one.label })),
      match: (row, value) => row.kind === value,
    },
    {
      key: 'division',
      label: 'Division',
      options: choicesOf(rows.map((row) => row.division)),
      match: (row, value) => row.division === value,
    },
  ]

  return (
    <Page head={approvalsHeading(waiting ?? [], loading, asks.length)} sub={approvalsSub(waiting ?? [], tasks.loading)}>
      <div className="dgrid-tiles">
        <Buckets buckets={tiles} open={kind} onToggle={toggle} />
      </div>
      <ApproverGrid
        label="Waiting on you"
        rows={rows}
        filters={filters}
        order={waitingOrder}
        empty="A request lands here when it needs your cross-check or your decision."
        loading={loading}
        asked="Asked"
        when="Waiting"
        orderLabel="Longest waiting first"
      />
    </Page>
  )
}

/** "Oldest has waited 3 days": the tile's sentence. */
function oldestWaiting(rows: readonly ApproverItem[]): string {
  const oldest = [...rows].sort((a, b) => b.ageHours - a.ageHours)[0]
  return oldest ? `Oldest has waited ${oldest.when}.` : ''
}
