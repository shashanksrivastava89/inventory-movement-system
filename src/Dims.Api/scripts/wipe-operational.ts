/**
 * Empty an environment's operational data and its demo inventory, keeping its
 * configuration — so the seed can load the register again from nothing.
 *
 *   npx tsx scripts/wipe-operational.ts                         # says what it would empty, and where
 *   npx tsx scripts/wipe-operational.ts --confirm dims@<host>   # empties it
 *   npx tsx prisma/seed.ts                                       # then loads the register
 *
 * The note from UAT: reset the demo inventory from the latest register —
 * delete everything and seed again. Every request, case and challan points at
 * a unit, so the inventory cannot go on its own. What goes is everything a
 * booking made — requests, cases, movements, the numbers they drew, papers,
 * notices, the audit trail — and the inventory. What stays is what configures
 * the environment: people and their roles, the approval routes, locations,
 * carriers, settings, customers, categories, document templates, and the
 * record that the approval matrix file was applied (without it the next seed
 * would apply the file over IT's edits in User Management).
 *
 * Not `prisma migrate reset`: that drops the configuration with the data, and
 * Prisma refuses to run it unattended.
 *
 * Guarded twice. It names the database and host it is connected to, and does
 * nothing unless `--confirm` repeats them exactly. And the challan numbers
 * restart at 1, so a stored paper from before — `challans/DEMO_001_26-v1.pdf` —
 * would refuse the new DEMO/001/26: where the papers live in the database they
 * are emptied with it, a local blob root is emptied too, and an Azure container
 * is refused unless `--purge-blobs` says to empty it as well.
 */

import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { driverFor } from '../src/infrastructure/storage.service'
import { LocalBlobStore } from '../src/infrastructure/storage/local-blob-store'

/** Everything a booking made, and the inventory it was made against. */
const EMPTIED = [
  'DemoRequest',
  'DemoRequestLine',
  'RequestRound',
  'RequestCorrection',
  'ApprovalTask',
  'ApprovalTaskCandidate',
  'ApprovalDecision',
  'DemoExtension',
  'DemoExtensionCandidate',
  'Reservation',
  'AvailabilitySubscription',
  'DemoCase',
  'MovementLeg',
  'MovementLegLine',
  'LegEvent',
  'CaseEvent',
  'DocketSend',
  'DocketPaper',
  'GeneratedDocument',
  'Attachment',
  'DocumentBlob',
  'FollowUp',
  'NotificationLog',
  'InAppNotification',
  'OutboxMessage',
  'AuditEvent',
  'NumberAllocation',
  'NumberingSeriesStart',
  'ShipToAddress',
  'AssetStatusHistory',
  'AssetStatus',
  'DemoAsset',
  'Product',
  'JobRun',
  'JobLease',
] as const

/** Import history that configures the environment, and is kept. */
const KEPT_IMPORTS = ['CUSTOMER', 'APPROVAL_MATRIX'] as const

function target(url: string | undefined): { database: string; host: string } {
  if (!url) throw new Error('DATABASE_URL is not set.')
  const parsed = new URL(url)
  return { database: decodeURIComponent(parsed.pathname.replace(/^\//, '')), host: parsed.hostname }
}

function optionAfter(flag: string): string | null {
  const at = process.argv.indexOf(flag)
  return at >= 0 ? (process.argv[at + 1] ?? null) : null
}

async function counts(prisma: PrismaClient): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  for (const table of EMPTIED) {
    const rows = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*)::bigint AS n FROM "${table}"`)
    out.set(table, Number(rows[0]?.n ?? 0))
  }
  return out
}

async function emptyAzure(): Promise<number> {
  const { BlobServiceClient } = await import('@azure/storage-blob')
  const service = process.env['AZURE_STORAGE_CONNECTION_STRING']
    ? BlobServiceClient.fromConnectionString(process.env['AZURE_STORAGE_CONNECTION_STRING'])
    : new BlobServiceClient(process.env['AZURE_STORAGE_ACCOUNT_URL'] ?? '', new (await import('@azure/identity')).DefaultAzureCredential())
  const container = service.getContainerClient(process.env['AZURE_STORAGE_CONTAINER'] ?? 'dims')
  let removed = 0
  for await (const blob of container.listBlobsFlat()) {
    await container.deleteBlob(blob.name)
    removed += 1
  }
  return removed
}

async function main(): Promise<void> {
  const where = target(process.env['DATABASE_URL'])
  const named = `${where.database}@${where.host}`
  const driver = driverFor(process.env)
  const confirmed = optionAfter('--confirm')
  const prisma = new PrismaClient()

  try {
    const before = await counts(prisma)
    console.log(`Connected to ${named}; documents are kept in ${driver}.`)
    for (const [table, n] of before) if (n) console.log(`  ${table.padEnd(26)} ${n}`)

    if (confirmed !== named) {
      console.log(`\nNothing was emptied. To empty it: --confirm ${named}`)
      return
    }
    if (driver === 'azure' && !process.argv.includes('--purge-blobs')) {
      console.log('\nRefused: the papers live in an Azure container, and the restarted challan numbers would meet them.')
      console.log('Add --purge-blobs to empty the container too.')
      process.exitCode = 1
      return
    }

    console.log(`\nEmptying ${named} — the time now, for a point-in-time restore: ${new Date().toISOString()}`)
    await prisma.$transaction(
      async (tx) => {
        const kept = KEPT_IMPORTS.map((code) => `'${code}'`).join(', ')
        const gone = `SELECT "id" FROM "ImportBatch" WHERE "sourceType" NOT IN (${kept})`
        await tx.$executeRawUnsafe(`DELETE FROM "ImportException" WHERE "importBatchId" IN (${gone})`)
        await tx.$executeRawUnsafe(`DELETE FROM "ImportRow" WHERE "importBatchId" IN (${gone})`)
        await tx.$executeRawUnsafe(`DELETE FROM "ImportBatch" WHERE "sourceType" NOT IN (${kept})`)
        // No CASCADE: a table this list forgot, still pointing at one it empties, stops the whole thing.
        // RESTART IDENTITY: the inventory starts again at DIMS-00001, as a fresh one should.
        await tx.$executeRawUnsafe(`TRUNCATE TABLE ${EMPTIED.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY`)
        await tx.$executeRawUnsafe(`UPDATE "NumberingSeries" SET "nextValue" = 1`)
      },
      { timeout: 120_000 },
    )

    if (driver === 'local') {
      const root = LocalBlobStore.rootFrom(process.env['BLOB_ROOT'], resolve(join(__dirname, '..')))
      if (existsSync(root)) {
        for (const entry of readdirSync(root)) rmSync(join(root, entry), { recursive: true, force: true })
        console.log(`  emptied the blob root ${root}`)
      }
    } else if (driver === 'azure') {
      console.log(`  removed ${await emptyAzure()} blobs from the container`)
    }

    const after = await counts(prisma)
    const left = [...after].filter(([, n]) => n > 0)
    console.log(left.length ? `Left behind: ${left.map(([t, n]) => `${t} ${n}`).join(', ')}` : 'Emptied.')
    console.log('Every numbering series restarts at 1. Now run: npx tsx prisma/seed.ts')
  } finally {
    await prisma.$disconnect()
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
