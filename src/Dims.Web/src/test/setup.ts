/**
 * Test setup, for both environments.
 *
 * jest-dom's matchers are only meaningful where there is a document, and
 * loading them is not free: pulled in unconditionally they added five seconds
 * to a two-and-a-half second suite, paid by two hundred and seventy domain
 * tests that will never call `toBeInTheDocument`.
 *
 * So the DOM half is conditional. The setup file stays single, which is what
 * matters for the person writing a test — they never have to think about which
 * environment they are in.
 */

import { afterEach } from 'vitest'

if (typeof document !== 'undefined') {
  await import('@testing-library/jest-dom/vitest')

  /**
   * Unmount between tests.
   *
   * Testing Library registers this itself when vitest runs with `globals`,
   * which this project does not — so without it the previous test's DOM is
   * still on the page and a query that should find one element finds two. The
   * failure reads as a bug in the component, which cost twenty minutes the
   * first time.
   */
  const { cleanup } = await import('@testing-library/react')
  afterEach(cleanup)
}

export {}
