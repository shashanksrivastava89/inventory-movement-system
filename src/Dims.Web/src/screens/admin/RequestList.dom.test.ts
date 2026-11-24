/**
 * The desk's two request screens are one table (28-Sep-2026, Shashank: "keep
 * the Active requests grid similar to All requests, for 1:1 mind mapping").
 *
 * They had drifted apart once: Active requests grew columns of its own -- a
 * Shipment, a Date that meant something different on every line -- and All
 * requests kept the words from before the stage table. So both screens draw
 * `REQUEST_COLUMNS` and `RequestRow`, and neither may declare columns of its
 * own; a screen that wants a column adds it to both.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REQUEST_COLUMNS } from './RequestList'

const source = (name: string) => readFileSync(join(process.cwd(), 'src', 'screens', 'admin', name), 'utf8')

describe('the desk’s two request tables', () => {
  it.each(['Today.tsx', 'AllRequests.tsx'])('%s draws the one table, and no columns of its own', (name) => {
    const text = source(name)
    expect(text).toContain('columns={REQUEST_COLUMNS}')
    expect(text).toContain('<RequestRow item={item} />')
    expect(text).not.toMatch(/GridColumn<TodayItem>\[\]\s*=/)
  })

  it('is read by its headers: the same six on both, the date being when it was last updated', () => {
    expect(REQUEST_COLUMNS.map((column) => column.label)).toEqual([
      'Reference',
      'Customer',
      'Requestor',
      'Status',
      'Next step',
      'Updated',
    ])
  })
})
