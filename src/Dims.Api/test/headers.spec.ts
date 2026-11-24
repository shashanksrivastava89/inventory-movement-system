/**
 * What every response carries, whoever asked for it.
 *
 * Measured before any of this existed: the SPA bundle was 424 KB served raw,
 * the JSON lists 38–46 KB served raw, every hashed asset revalidated on every
 * load, and each response announced the framework it came from. None of that
 * is visible in a unit test of a service, and all of it is what a person on
 * the Chennai desk's connection actually waits for.
 */

import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { NestExpressApplication } from '@nestjs/platform-express'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { AppModule } from '../src/app.module'
import {
  apiCacheHeaders,
  compressionMiddleware,
  securityMiddleware,
  STATIC_MAX_AGE,
  staticHeaders,
} from '../src/common/http'

/** The desk, who can see every case — the biggest list there is to compress. */
const DESK = 'jorja_dornan@example.com'

let app: INestApplication

/** The repo-root `public/`, which is where the SPA build lands. */
const spaRoot = join(__dirname, '..', '..', '..', 'public')

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = moduleRef.createNestApplication<NestExpressApplication>()
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
  const express = app.getHttpAdapter().getInstance() as { disable: (name: string) => void }
  express.disable('x-powered-by')
  app.use(securityMiddleware())
  app.use(compressionMiddleware())
  app.use(apiCacheHeaders)
  if (existsSync(spaRoot)) app.useStaticAssets(spaRoot, { maxAge: STATIC_MAX_AGE, setHeaders: staticHeaders })
  await app.init()
}, 60_000)

afterAll(async () => {
  await app?.close()
})

describe('what comes back with a list', () => {
  it('is compressed when the client can take it', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/cases')
      .set('x-dims-dev-user', DESK)
      .set('Accept-Encoding', 'gzip, deflate, br')

    expect(response.status).toBe(200)
    // Supertest decodes it; the header is the proof it arrived encoded.
    expect(response.headers['content-encoding']).toMatch(/gzip|br|deflate/)
  })

  /**
   * A case list is somebody's own data and must not sit in a shared cache;
   * `no-cache` still allows the browser to keep it and revalidate, which is
   * what turns a repeat visit into a 304 with no body.
   */
  it('is private, and revalidated rather than trusted', async () => {
    const response = await request(app.getHttpServer()).get('/api/cases').set('x-dims-dev-user', DESK)

    expect(response.headers['cache-control']).toBe('private, no-cache')
  })

  /**
   * The dev-user header decides who the answer is about, so a cache that
   * ignored it would serve one person's cases to another.
   */
  it('varies on who asked', async () => {
    const response = await request(app.getHttpServer()).get('/api/cases').set('x-dims-dev-user', DESK)

    expect(response.headers['vary']).toContain('x-dims-dev-user')
  })

  it('does not say what it is built on', async () => {
    const response = await request(app.getHttpServer()).get('/api/cases').set('x-dims-dev-user', DESK)

    expect(response.headers['x-powered-by']).toBeUndefined()
  })

  it('carries the security headers a browser acts on', async () => {
    const response = await request(app.getHttpServer()).get('/api/cases').set('x-dims-dev-user', DESK)

    expect(response.headers['content-security-policy']).toContain("default-src 'self'")
    expect(response.headers['x-content-type-options']).toBe('nosniff')
    expect(response.headers['strict-transport-security']).toBeTruthy()
  })
})

/**
 * The first version of the matcher looked for `name.HASH.ext` and Vite writes
 * `name-HASH.ext`, so it matched nothing and every asset kept revalidating.
 * A unit test of `staticHeaders` would have passed — it was given the wrong
 * paths too. So this asks the server for a real built file.
 */
describe('a file with a hash in its name', () => {
  const anAsset = (): string | null => {
    const dir = join(spaRoot, 'assets')
    if (!existsSync(dir)) return null
    const found = readdirSync(dir).find((name) => /-[0-9a-zA-Z_-]{8,}\.js$/.test(name))
    return found ? `/assets/${found}` : null
  }

  it('is kept for a year, because its name can never mean anything else', async () => {
    const path = anAsset()
    if (!path) return
    const response = await request(app.getHttpServer()).get(path)
    expect(response.status).toBe(200)
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable')
  })

  it('but index.html is not, because it is the map to all of them', async () => {
    if (!existsSync(join(spaRoot, 'index.html'))) return
    const response = await request(app.getHttpServer()).get('/index.html')
    expect(response.headers['cache-control']).toBe('no-cache')
  })
})

describe('health', () => {
  it('still answers, because that is what App Service probes', async () => {
    const response = await request(app.getHttpServer()).get('/health')
    expect(response.status).toBe(200)
  })
})
