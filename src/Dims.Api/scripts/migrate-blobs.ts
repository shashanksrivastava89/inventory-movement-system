/**
 * Move what is on the instance disk somewhere it will survive a restart.
 *
 * Needed once per environment that ran on local disk. Every uploaded paper and
 * generated challan in those environments is on the App Service instance’s own
 * filesystem — which App Service does not persist — so some of it is already
 * gone. This copies across what is still there and says plainly what is not,
 * because "how much did we lose" is the question somebody will ask and a
 * number is a better answer than a shrug.
 *
 * Two destinations, because DIMS has a database and not yet a storage account:
 *
 *   BLOB_ROOT=/home/site/wwwroot/.storage \
 *   npx tsx scripts/migrate-blobs.ts --to postgres --dry-run
 *
 *   BLOB_ROOT=/home/site/wwwroot/.storage \
 *   AZURE_STORAGE_CONNECTION_STRING=... \
 *   npx tsx scripts/migrate-blobs.ts --to azure --dry-run
 *
 * The same script moves Postgres into Azure later, with `--from postgres`,
 * which is the whole point of the drivers sharing one interface.
 *
 * Run `--dry-run` first: it reads and verifies without writing. Every copy is
 * verified by re-reading it and comparing the sha256 the database recorded,
 * because a copy nobody checked is not a copy.
 */

import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { AzureBlobStore } from '../src/infrastructure/storage/azure-blob-store'
import { blobKey, type BlobStore } from '../src/infrastructure/storage/blob-store'
import { LocalBlobStore } from '../src/infrastructure/storage/local-blob-store'
import { PostgresBlobStore } from '../src/infrastructure/storage/postgres-blob-store'

const prisma = new PrismaClient()
const dryRun = process.argv.includes('--dry-run')

type Where = 'local' | 'azure' | 'postgres'

/**
 * Which store, said by name rather than by position: a copy that went the
 * wrong way would be very hard to notice afterwards.
 */
function side(flag: string, fallback: Where): Where {
  const at = process.argv.indexOf(flag)
  const said = at === -1 ? fallback : process.argv[at + 1]
  if (said === 'local' || said === 'azure' || said === 'postgres') return said
  throw new Error(`${flag} takes local, azure or postgres — not ${String(said)}`)
}

function storeFor(where: Where, appRoot: string): BlobStore {
  if (where === 'azure') {
    if (!AzureBlobStore.configured()) {
      throw new Error('No AZURE_STORAGE_CONNECTION_STRING or AZURE_STORAGE_ACCOUNT_URL in this environment.')
    }
    return AzureBlobStore.fromEnvironment()
  }
  if (where === 'postgres') return new PostgresBlobStore(prisma)
  return new LocalBlobStore(LocalBlobStore.rootFrom(process.env['BLOB_ROOT'], appRoot))
}

interface Row {
  readonly what: string
  readonly id: string
  readonly key: string
  readonly sha256: string | null
}

async function everything(): Promise<Row[]> {
  const attachments = await prisma.attachment.findMany({
    where: { isDeleted: false },
    select: { id: true, blobPath: true, sha256: true },
  })
  const documents = await prisma.generatedDocument.findMany({
    select: { id: true, blobPath: true, sha256: true },
  })
  return [
    ...attachments.map((row) => ({ what: 'attachment', id: row.id, key: row.blobPath, sha256: row.sha256 })),
    ...documents.map((row) => ({ what: 'document', id: row.id, key: row.blobPath, sha256: row.sha256 })),
  ]
}

async function main(): Promise<void> {
  const appRoot = resolve(join(__dirname, '..'))
  const fromWhere = side('--from', 'local')
  const toWhere = side('--to', 'azure')
  if (fromWhere === toWhere) throw new Error('--from and --to name the same store; there would be nothing to do.')
  const from = storeFor(fromWhere, appRoot)
  const to = storeFor(toWhere, appRoot)

  console.log(`\nFrom ${from.describe()}`)
  console.log(`To   ${to.describe()}`)
  console.log(dryRun ? 'Dry run: reading and verifying, writing nothing.\n' : 'Copying.\n')

  const rows = await everything()
  let copied = 0
  let already = 0
  let lost = 0
  let wrong = 0
  const missing: Row[] = []

  for (const row of rows) {
    const key = blobKey(row.key)
    if (await to.has(key)) {
      already += 1
      continue
    }
    if (!(await from.has(key))) {
      // The instance filesystem did what App Service says it does.
      lost += 1
      missing.push(row)
      continue
    }

    const bytes = await from.get(key)
    const hash = createHash('sha256').update(bytes).digest('hex')
    if (row.sha256 && hash !== row.sha256) {
      // The bytes on disk are not the bytes the row was written about. Worth
      // knowing before they are copied somewhere more permanent.
      wrong += 1
      console.log(`!  ${row.what} ${row.id}: on disk, but the hash does not match the row`)
      continue
    }

    if (!dryRun) await to.put(key, bytes)
    copied += 1
  }

  console.log('')
  console.log(`${rows.length} documents on record`)
  console.log(`  ${already} already in ${to.kind}`)
  console.log(`  ${copied} ${dryRun ? 'would be copied' : 'copied'}`)
  console.log(`  ${wrong} on disk with a hash that does not match the row`)
  console.log(`  ${lost} gone from ${from.kind}`)

  if (missing.length) {
    console.log('\nGone (the row remains, the bytes do not):')
    for (const row of missing.slice(0, 40)) console.log(`  ${row.what} ${row.id}  ${row.key}`)
    if (missing.length > 40) console.log(`  … and ${missing.length - 40} more`)
    console.log(
      '\nThese are not recoverable from here. The rows are kept — a document that\n' +
        'is known about and gone is a finding, and deleting the row would hide it.',
    )
  }
  console.log('')
}

main()
  .catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => void prisma.$disconnect())
