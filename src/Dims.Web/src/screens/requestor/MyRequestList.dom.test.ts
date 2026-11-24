/**
 * A requester's two request screens are one table (29-Sep-2026: "yes, same
 * treatment for the requester's lists"), as the desk's two are.
 *
 * They had drifted apart: the home drew the stage table's words under headers
 * of its own -- Where it is, Your next step, Requested -- and All your requests
 * the words from before the stage table, filtered by a stage list of its own.
 * So both screens draw `myRequestColumns`, the order card as their List view
 * and the one Status filter, and neither may declare columns of its own; a
 * screen that wants a column adds it to both.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { myRequestColumns } from './MyRequestList'

const source = (name: string) => readFileSync(join(process.cwd(), 'src', 'screens', 'requestor', name), 'utf8')

describe('a requester’s two request tables', () => {
  it.each(['Requests.tsx', 'AllMyRequests.tsx'])('%s draws the one table, and no columns of its own', (name) => {
    const text = source(name)
    expect(text).toContain('columns={myRequestColumns(now)}')
    expect(text).toContain('<OrderCard item={item} card={cardOf(item, now)} />')
    expect(text).toContain('rowHref={(item) => rowHrefOf(item, cardOf(item, now))}')
    expect(text).toContain('options: requesterStatusChoices(')
    expect(text).not.toMatch(/GridColumn<RequestorItem>\[\]\s*=/)
  })

  it('is read by its headers: the same six on both, the date being when it was last updated', () => {
    expect(myRequestColumns(new Date()).map((column) => column.label)).toEqual([
      'Reference',
      'Instrument',
      'Customer',
      'Status',
      'Next step',
      'Updated',
    ])
  })
})
