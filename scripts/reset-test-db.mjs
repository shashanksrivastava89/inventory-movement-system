#!/usr/bin/env node
/**
 * Throws the test database away and builds a new one.
 *
 * Deliberately *not* `prisma migrate reset`. That command drops and recreates
 * whatever DATABASE_URL happens to name, which is exactly the accident this
 * repository has already had once — and Prisma now refuses to run it
 * unattended for that reason, which is right.
 *
 * The test database needs none of that. It is declared in docker-compose.yml
 * with its data in tmpfs, so recreating the container *is* the reset: there is
 * no volume, no disk, and nothing that outlives the process. The blast radius
 * is one container by name, and it cannot be pointed at a real database
 * however the environment is configured.
 *
 *   npm --prefix src/Dims.Api run db:test:reset
 */

import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SERVICE = 'db-test'

const run = (command, args, options = {}) =>
  execFileSync(command, args, { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32', ...options })

/*
 * The documents go with the database.
 *
 * `guard-test-db.mjs` points every test command at `.storage-test`, so the
 * bytes a test wrote are as disposable as the rows that name them. Leaving
 * them behind would mean a fresh database drawing challan number 1 into a file
 * the last run already wrote, which the store refuses: correctly, and
 * confusingly.
 */
rmSync(join(ROOT, 'src', 'Dims.Api', '.storage-test'), { recursive: true, force: true })

console.log(`  Recreating the ${SERVICE} container — its data lives in tmpfs, so this is the whole reset.`)
run('docker', ['compose', 'rm', '--stop', '--force', '--volumes', SERVICE])
run('docker', ['compose', 'up', '-d', '--wait', SERVICE])

console.log('  Applying migrations and seeding…')
run('node', [join(ROOT, 'scripts', 'guard-test-db.mjs'), 'npx', 'prisma', 'migrate', 'deploy'])
run('node', [join(ROOT, 'scripts', 'guard-test-db.mjs'), 'npx', 'tsx', 'prisma/seed.ts'])
console.log('  Done. The next test run starts from here.')
