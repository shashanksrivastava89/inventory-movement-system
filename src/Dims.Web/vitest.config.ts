import { defineConfig } from 'vitest/config'

/**
 * Test configuration, deliberately separate from vite.config.ts.
 *
 * Vitest 2 carries its own copy of Vite 5 while the build runs on Vite 6, so a
 * single config file cannot type-check: the `plugins` array is Vite 6's
 * `Plugin` and the config it goes into is Vite 5's. Keeping them apart is the
 * honest fix, and it costs nothing — tsconfig sets `jsx: "react-jsx"`, so
 * esbuild transforms JSX on its own and the tests never needed the React
 * plugin (its job is fast refresh, which is a dev-server concern).
 *
 * Merge the two again when Vitest moves to Vite 6.
 */
export default defineConfig({
  test: {
    /**
     * Domain tests run in Node, because the domain has no I/O and no DOM and
     * should not need one to be tested. A handful of things genuinely cannot
     * be proved without a document — that a label is tied to its input, that
     * Escape closes a sheet, that focus returns to the button that opened it —
     * and those files say so in their name and get jsdom.
     *
     * Splitting on the filename rather than running everything in jsdom keeps
     * the suite under three seconds, and keeps the pressure where it belongs:
     * a rule that needs a browser to test probably belongs in the domain.
     */
    environmentMatchGlobs: [['src/**/*.dom.test.{ts,tsx}', 'jsdom']],
    setupFiles: ['src/test/setup.ts'],
  },
})
