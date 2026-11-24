/**
 * Two things the performance pass of 28-Sep-2026 put in, held here: the
 * database pool is sized rather than left at two per core plus one, and every
 * response says how long the server spent on it.
 */

import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { pooledUrl } from '../infrastructure/prisma.service'
import { serverTiming } from './http'

describe('the database pool', () => {
  it('asks for ten connections where the address says nothing', () => {
    expect(pooledUrl('postgresql://u:p@host:5432/dims?sslmode=require', '10')).toBe(
      'postgresql://u:p@host:5432/dims?sslmode=require&connection_limit=10&pool_timeout=20',
    )
    expect(pooledUrl('postgresql://u:p@host:5432/dims', '10')).toBe(
      'postgresql://u:p@host:5432/dims?connection_limit=10&pool_timeout=20',
    )
  })

  it('keeps an address that already says how big its pool is, and leaves an absent one absent', () => {
    const own = 'postgresql://u:p@host:5432/dims?connection_limit=4'
    expect(pooledUrl(own, '10')).toBe(own)
    expect(pooledUrl(undefined, '10')).toBeUndefined()
  })
})

describe('how long the server took', () => {
  it('writes Server-Timing as the head goes out', () => {
    const headers = new Map<string, string>()
    const response = Object.assign(new EventEmitter(), {
      headersSent: false,
      getHeader: (name: string) => headers.get(name.toLowerCase()),
      setHeader: (name: string, value: string) => headers.set(name.toLowerCase(), value),
      writeHead: () => response,
    })
    let passed = false
    serverTiming({} as never, response as never, () => {
      passed = true
    })
    expect(passed).toBe(true)
    ;(response.writeHead as () => unknown)()
    expect(headers.get('server-timing')).toMatch(/^app;dur=\d+(\.\d)?$/)
  })
})
