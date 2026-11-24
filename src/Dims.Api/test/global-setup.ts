/**
 * What has to be true before a single test runs.
 *
 * The suite drives the real services against a real Postgres, which is the
 * point — a partial unique index refusing a second writer cannot be proved
 * against a fake. The cost is that the tests *write*: they open cases, draw
 * challan numbers and leave notifications behind. Pointed at the development
 * database, which is where they ran until now, that is how the demo data came
 * to hold movements nobody made.
 *
 * `scripts/guard-test-db.mjs` is the gate; this is the lock on the inside of
 * the door. It refuses to let the suite start against anything but a database
 * whose name ends with `_test`, because a guard you can walk around by typing
 * `npx vitest run` is not a guard.
 *
 * Then it makes the database usable: migrations applied, reference data
 * seeded, and the challan series marked as disposable - which is
 * `prisma/disposable.ts`, shared with the scenario seed, because both fill a
 * database with invented movements and both leave the numbers where somebody
 * will read them.
 */

import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { markSeriesAsTest } from '../prisma/disposable'

const API_DIR = join(__dirname, '..')
const MIGRATIONS_DIR = join(API_DIR, 'prisma', 'migrations')


function refuse(why: string, ...detail: string[]): never {
  const lines = [
    '',
    `  The API test suite refused to start: ${why}`,
    '',
    ...detail.map((line) => `  ${line}`),
    '',
    '  Run the suite the way it is meant to be run:',
    '',
    '    docker compose up -d db-test',
    '    npm --prefix src/Dims.Api test',
    '',
    '  That goes through scripts/guard-test-db.mjs, which is the only thing',
    '  that sets DATABASE_URL for the tests.',
    '',
  ]
  throw new Error(lines.join('\n'))
}

function targetDatabase(): { url: string; name: string } {
  const url = process.env.DATABASE_URL
  if (!url) refuse('DATABASE_URL is not set.')

  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return refuse('DATABASE_URL is not a valid connection string.')
  }

  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''))
  if (!name.endsWith('_test')) {
    refuse(
      `it is pointed at "${name}", which is not a test database.`,
      'These tests write. They open cases, draw challan numbers and leave',
      'notifications behind, so they only ever run against a database whose',
      'name ends with _test.',
    )
  }
  return { url, name }
}

/** True when the database is missing a migration that exists on disk. */
async function migrationsAreBehind(prisma: PrismaClient): Promise<boolean> {
  const onDisk = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)

  try {
    const applied = await prisma.$queryRaw<{ migration_name: string }[]>`
      select migration_name from "_prisma_migrations" where finished_at is not null
    `
    const done = new Set(applied.map((row) => row.migration_name))
    return onDisk.some((name) => !done.has(name))
  } catch {
    // No _prisma_migrations table at all: an empty database.
    return true
  }
}

function run(command: string, args: string[]): void {
  execFileSync(command, args, {
    cwd: API_DIR,
    stdio: 'inherit',
    // npx is a .cmd on Windows and cannot be spawned without one.
    shell: process.platform === 'win32',
    env: process.env,
  })
}

export async function setup(): Promise<void> {
  const { name } = targetDatabase()
  const prisma = new PrismaClient()

  try {
    const fresh = process.env.DIMS_TEST_FRESH === '1'
    if (fresh || (await migrationsAreBehind(prisma))) {
      console.log(`\n  Bringing ${name} up to date…`)
      run('npx', ['prisma', 'migrate', 'deploy'])
    }

    // The reference data is what every test stands on: categories, document
    // types, the approval matrix, the numbering series. Seeding is idempotent,
    // so the only question is whether it has happened at all.
    const seeded = await prisma.categoryMaster.count()
    if (fresh || seeded === 0) {
      console.log(`  Seeding ${name}…`)
      run('npx', ['tsx', 'prisma/seed.ts'])
    }

    await markSeriesAsTest(prisma, (line) => console.log(line))

    /**
     * And one case resting at every stage of a booking.
     *
     * Eight tests here read a case rather than making one - what a bell shows
     * when you open the thing it is about, what a list answers with, which
     * approvals a job chases - and they were passing because somebody had
     * happened to run the scenario seed against this database first. That is
     * the same fault as a browser spec opening "the first SUBMITTED request":
     * the suite was describing the database it found. So the suite makes it,
     * the way it makes the reference data, and `docs/scenarios.md` says what
     * is in it.
     *
     * Only when there are none. The seed refuses a second stable run itself,
     * and re-running it would move every reference the browser tests hold.
     *
     * Through its own npm script rather than tsx: the seed boots the real Nest
     * application, which needs `emitDecoratorMetadata`, and esbuild does not
     * emit it. Under tsx every injected dependency arrives undefined.
     */
    if ((await prisma.demoCase.count()) === 0) {
      console.log(`  Walking the scenarios into ${name}…`)
      run('npm', ['run', 'seed:scenarios', '--', '--stable'])
    }
  } finally {
    await prisma.$disconnect()
  }
}
