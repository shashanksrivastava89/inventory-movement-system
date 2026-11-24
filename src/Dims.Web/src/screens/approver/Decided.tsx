/**
 * Every decision this approver has taken — the queue's grid, over the history.
 *
 * Read from the decisions rather than from the requests: a decision can never
 * be edited, so it is the reliable record of what was agreed and on what
 * basis. A rejected request that was later resubmitted shows both decisions,
 * which is the point. More time granted or refused sits in the same list.
 *
 * Approved or declined is a filter kept under `?lens=`, the key the old
 * chips wrote, so a reload and a shared link agree.
 */

import { dims } from '../../api/client'
import { useResource } from '../../app/cache'
import { useSession } from '../../app/session'
import { useExtensionsDecided } from '../../app/store/hooks'
import {
  ASKED_KINDS,
  decidedHeading,
  decidedItems,
  decidedOrder,
  decidedSub,
  OUTCOMES,
  type ApproverItem,
} from '../../domain/approvals'
import { Buckets, Page, useOpenBucket, type BucketSpec, type GridFilter } from '../../ui'
import { ApproverGrid } from './ApproverGrid'

export function Decided() {
  const session = useSession()
  const history = useResource('decided', () => dims.decided(50))
  // More time granted or refused: an approver's alone.
  const moreTime = useExtensionsDecided(session.persona === 'approver')
  const asks = moreTime.data ?? []

  const all = history.data ?? []
  const rows = decidedItems(all, asks)
  const loading = history.loading && !history.data
  const [lens, toggle] = useOpenBucket(null, 'lens')

  const tiles: BucketSpec[] = OUTCOMES.map((outcome) => {
    const n = rows.filter((row) => row.lens === outcome.value).length
    return {
      key: outcome.value,
      n: loading ? '—' : n,
      title: outcome.label,
      tone: outcome.tone,
      icon: outcome.icon,
      detail: loading ? '' : n ? `The latest on ${rows.find((row) => row.lens === outcome.value)?.when ?? ''}.` : 'None yet.',
    }
  })

  const filters: GridFilter<ApproverItem>[] = [
    {
      key: 'lens',
      label: 'Outcome',
      hidden: true,
      options: OUTCOMES.map((outcome) => ({ value: outcome.value, label: outcome.label })),
      match: (row, value) => row.lens === value,
    },
    {
      key: 'kind',
      label: 'Asked',
      options: ASKED_KINDS.filter((kind) => rows.some((row) => row.kind === kind.value)).map((kind) => ({
        value: kind.value,
        label: kind.label,
      })),
      match: (row, value) => row.kind === value,
    },
  ]

  return (
    <Page head={decidedHeading(all, loading, asks.length)} sub={decidedSub(all, asks.length)}>
      <div className="dgrid-tiles">
        <Buckets buckets={tiles} open={lens} onToggle={toggle} />
      </div>
      <ApproverGrid
        label="What you decided"
        rows={rows}
        filters={filters}
        order={decidedOrder}
        empty="A decision appears here the moment you take one."
        loading={loading}
        asked="Decided"
        when="On"
        orderLabel="Latest first"
      />
    </Page>
  )
}
