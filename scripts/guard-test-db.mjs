#!/usr/bin/env node
/**
 * Runs a command against the test database, and only the test database.
 *
 * The API suite drives the real services. It draws real challan numbers, opens
 * real cases and leaves real notifications behind — and until now it did all of
 * that against the development database, because `test/fixtures.ts` builds a
 * PrismaClient with no argument and Prisma reads DATABASE_URL. That is why the
 * dev database carries thousands of notifications whose entity was deleted and
 * a statutory series with gaps nobody can explain.
 *
 * So every test command goes through here, and this is the only thing that
 * sets DATABASE_URL for them. The rules are cheap to state and impossible to
 * argue with at 2am:
 *
 *   1. The database name must end with `_test`.
 *   2. The host must be local. A connection string pointing anywhere else is
 *      refused outright, whatever it is called — UAT is reached deliberately,
 *      with a command typed in full, never by a script that inherited an
 *      environment variable.
 *
 * Where the connection string comes from, in order:
 *
 *   1. DATABASE_URL_TEST, from the environment or from src/Dims.Api/.env.
 *   2. The `db-test` service in docker-compose.yml.
 *
 * The second is why `docker compose up -d db-test && npm test` works on a
 * fresh clone with nothing to configure: the compose file already declares the
 * port, the database and the local development credentials, so repeating them
 * in a second file would only be a chance for the two to disagree. If the
 * compose file is ever restructured this stops finding them and refuses with a
 * message saying what to set — which is the right way for it to fail.
 *
 *   node scripts/guard-test-db.mjs npx vitest run
 */

import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const API_DIR = join(ROOT, 'src', 'Dims.Api')
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', 'db-test', 'host.docker.internal'])

/**
 * Reads one variable out of an env file without pulling in a dotenv
 * dependency, and without putting the rest of the file into this process.
 * The real environment wins, so a shell export and CI both override the file.
 */
function fromEnvFile(name) {
  for (const file of [join(API_DIR, '.env'), join(ROOT, '.env')]) {
    if (!existsSync(file)) continue
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line)
      if (match?.[1] === name) return match[2].trim().replace(/^["']|["']$/g, '')
    }
  }
  return undefined
}

/** The `db-test` service block of docker-compose.yml, as the values we need. */
function fromCompose() {
  const file = join(ROOT, 'docker-compose.yml')
  if (!existsSync(file)) return undefined

  const lines = readFileSync(file, 'utf8').split(/\r?\n/)
  const start = lines.findIndex((line) => /^ {2}db-test:\s*$/.test(line))
  if (start < 0) return undefined
  const after = lines.findIndex((line, i) => i > start && /^ {2}\S/.test(line))
  const block = lines.slice(start, after < 0 ? lines.length : after)

  // Scanned line by line rather than with a regex built out of the key: a
  // pattern assembled in a template literal needs its backslashes doubled, and
  // an undoubled one silently matches nothing instead of failing loudly.
  const value = (key) => {
    const hit = block.find((line) => line.trim().startsWith(`${key}:`))
    return hit?.slice(hit.indexOf(':') + 1).trim()
  }
  const user = value('POSTGRES_USER')
  const password = value('POSTGRES_PASSWORD')
  const database = value('POSTGRES_DB')
  // "5435:5432" — the host side is what a process on this machine dials.
  const published = block.map((line) => /^-\s*"?(\d+):\d+"?$/.exec(line.trim())).find(Boolean)
  const port = published?.[1]
  if (!user || !password || !database || !port) return undefined

  const credentials = `${encodeURIComponent(user)}:${encodeURIComponent(password)}`
  return `postgresql://${credentials}@127.0.0.1:${port}/${database}?schema=public`
}

function refuse(why, ...detail) {
  console.error(`\n  Refused: ${why}\n`)
  for (const line of detail) console.error(`  ${line}`)
  console.error(
    '\n  Start the test database with:  docker compose up -d db-test\n' +
      '  Or name one yourself with DATABASE_URL_TEST in src/Dims.Api/.env — its\n' +
      '  database name has to end with _test and its host has to be local.\n',
  )
  process.exit(1)
}

const url = process.env.DATABASE_URL_TEST ?? fromEnvFile('DATABASE_URL_TEST') ?? fromCompose()
if (!url) {
  refuse(
    'no test database could be resolved.',
    'DATABASE_URL_TEST is not set and docker-compose.yml has no readable db-test service.',
    'This command will not fall back to DATABASE_URL.',
  )
}

let parsed
try {
  parsed = new URL(url)
} catch {
  refuse('the test connection string could not be parsed as a URL.')
}

const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''))
if (!database.endsWith('_test')) {
  refuse(
    `the database is called "${database}", which does not end with _test.`,
    'Only a database whose name ends with _test may be migrated, seeded or reset by this command.',
  )
}
if (!LOCAL_HOSTS.has(parsed.hostname)) {
  refuse(
    `the host is "${parsed.hostname}", which is not local.`,
    'A remote database is never migrated or reset from a script. Run the command by',
    'hand against it if that is really what you mean.',
  )
}

// Leading KEY=value pairs set variables for the command, the way `env` does.
// It saves a cross-env dependency for the one script that needs a flag, and it
// reads the same on Windows as it does anywhere else.
const rest = process.argv.slice(2)
const extraEnv = {}
while (rest.length && /^[A-Z][A-Z0-9_]*=/.test(rest[0])) {
  const assignment = rest.shift()
  const at = assignment.indexOf('=')
  extraEnv[assignment.slice(0, at)] = assignment.slice(at + 1)
}

const [command, ...args] = rest
if (!command) {
  refuse('no command was given.', 'Usage: node scripts/guard-test-db.mjs [KEY=value…] <command> [args…]')
}

/**
 * The test world's documents live beside the test database, not beside the
 * developer's.
 *
 * A challan is written once: the blob store refuses to overwrite a key,
 * deliberately, because a document of record whose bytes changed is worse than
 * one that is missing. That rule and a disposable database do not get on. The
 * test database lives in tmpfs, so recreating the container restarts the
 * numbering series at 1, and the very first challan then collides with the
 * file the last run left on disk. The suite only ever got away with it because
 * its series carries a TST prefix, which changes the file name by accident
 * rather than by design.
 *
 * So the same thing that decides which database a test command talks to also
 * decides where its documents go. Reset one and the other goes with it.
 */
const blobRoot = process.env.BLOB_ROOT ?? join(API_DIR, '.storage-test')

console.log(`  → ${database} at ${parsed.hostname}:${parsed.port || 5432}`)

/**
 * Windows cannot spawn `npx` directly: it is a .cmd, and Node refuses to
 * execute one without a shell. `shell: true` would do it, but it concatenates
 * the arguments into a command line without escaping them, so anything
 * carrying a space or a quote arrives mangled. So the command line is built
 * and quoted here, the way cross-spawn does it, and handed to cmd.exe
 * verbatim. On everything else the arguments go straight across untouched.
 */
function launch(command, args) {
  if (process.platform !== 'win32') return { file: command, argv: args, options: {} }

  const quote = (arg) => (/[\s"^&|<>()]/.test(arg) ? `"${arg.replace(/(\*)"/g, '$1$1\\"')}"` : arg)
  const line = [command, ...args].map(quote).join(' ')
  return {
    file: process.env.ComSpec ?? 'cmd.exe',
    argv: ['/d', '/s', '/c', `"${line}"`],
    // cmd.exe wants the line exactly as written above; without this Node adds
    // a second layer of quoting and cmd sees the outer quotes as part of the
    // program name.
    options: { windowsVerbatimArguments: true },
  }
}

const { file, argv, options } = launch(command, args)
const child = spawn(file, argv, {
  ...options,
  // Prisma, the seed and vitest all read DATABASE_URL. Replacing it here is
  // what makes the guard binding rather than advisory: there is no second way
  // in for the process underneath, and nothing downstream needs a flag.
  env: { ...process.env, ...extraEnv, DATABASE_URL: url, DATABASE_URL_TEST: url, BLOB_ROOT: blobRoot },
  stdio: 'inherit',
  cwd: API_DIR,
})
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)))
child.on('error', (error) => {
  console.error(`  Could not run ${command}: ${error.message}`)
  process.exit(1)
})
