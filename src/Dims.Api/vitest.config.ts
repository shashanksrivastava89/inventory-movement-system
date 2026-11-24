import { defineConfig } from 'vitest/config'
import swc from 'unplugin-swc'

export default defineConfig({
  // Nest's DI reads design-time type metadata that only a decorator-aware
  // compiler emits. esbuild does not, so the e2e test would boot an app whose
  // services were all undefined; SWC with decorator metadata does.
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
    // Refuses to run against anything but a _test database, then brings it up
    // to date. Runs once, before the first file.
    globalSetup: ['test/global-setup.ts'],
    // Runs in every worker: silences the schedule before Nest boots.
    setupFiles: ['test/setup-each.ts'],
    // Real parallel transactions against a real Postgres — files must not race
    // each other for the same fixture rows.
    fileParallelism: false,
    testTimeout: 45_000,
    hookTimeout: 45_000,
  },
})
