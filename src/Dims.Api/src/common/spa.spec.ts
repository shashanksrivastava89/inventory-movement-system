/**
 * The page a link preview reads, with the environment's address in it.
 */

import { describe, expect, it } from 'vitest'
import { originOf, ORIGIN_TOKEN, spaShell } from './spa'

describe('the address a link preview is given', () => {
  it("is the deployment's own base where one is set, without a trailing slash", () => {
    expect(originOf('https://your-app.azurewebsites.net/', 'https', 'anything.example')).toBe(
      'https://your-app.azurewebsites.net',
    )
  })

  it('is the host the request came to otherwise, on the protocol it came by', () => {
    expect(originOf(undefined, 'https', 'your-app.azurewebsites.net')).toBe('https://your-app.azurewebsites.net')
    expect(originOf('', 'http', 'dims.test:3101')).toBe('http://dims.test:3101')
  })

  it('is nothing for a host header that is not a plain name, so the page keeps a relative path', () => {
    expect(originOf(undefined, 'https', 'evil.example/"><script>')).toBe('')
    expect(originOf(undefined, 'https', undefined)).toBe('')
  })
})

describe('the page, served', () => {
  it('has every mark filled with the address, and nothing else touched', () => {
    const page = `<meta property="og:image" content="${ORIGIN_TOKEN}/brand/dims-logo-512.png"><meta property="og:url" content="${ORIGIN_TOKEN}/">`
    const served = spaShell(page)('https://your-app.azurewebsites.net')
    expect(served).toBe(
      '<meta property="og:image" content="https://your-app.azurewebsites.net/brand/dims-logo-512.png"><meta property="og:url" content="https://your-app.azurewebsites.net/">',
    )
  })
})
