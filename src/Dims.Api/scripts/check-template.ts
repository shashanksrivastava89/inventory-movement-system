/**
 * Download the template, send it straight back, and print what moved.
 *
 * The template is the master in the shape the parser reads. A round trip that
 * reports changes means the two halves have drifted — and a diff full of
 * noise is a diff nobody reads, which defeats the point of staging before
 * applying.
 *
 *   node ../../scripts/guard-test-db.mjs npx tsx scripts/check-template.ts CUSTOMER
 */

import { NestFactory } from '@nestjs/core'
import { AppModule } from '../src/app.module'
import { ImportService } from '../src/imports/import.service'
import { PrismaService } from '../src/infrastructure/prisma.service'

async function main(): Promise<void> {
  const dataset = process.argv[2] ?? 'CUSTOMER'
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false })
  const imports = app.get(ImportService)
  const prisma = app.get(PrismaService)
  const me = await prisma.appUser.findFirst({ select: { id: true, email: true, displayName: true } })

  const drawn = await imports.template(dataset)
  const staged = await imports.stage(
    dataset,
    { originalname: drawn.fileName, buffer: drawn.bytes },
    { id: me!.id, email: me!.email, displayName: me!.displayName, roles: ['SYS_ADMIN'] },
  )

  console.log(
    `\n  ${dataset}: ${staged.rowCount} rows — ${staged.unchangedCount} unchanged, ` +
      `${staged.acceptedCount} would change, ${staged.rejectedCount} refused\n`,
  )

  const fields: Record<string, number> = {}
  for (const row of staged.preview) for (const change of row.changes ?? []) fields[change.field] = (fields[change.field] ?? 0) + 1
  if (Object.keys(fields).length) console.log('  differs on:', fields, '\n')

  for (const row of staged.preview.filter((one) => one.changes?.length || one.outcome === 'REJECTED').slice(0, 8)) {
    if (row.outcome === 'REJECTED') console.log(`  REFUSED ${row.key}: ${row.message ?? ''}`)
    for (const change of row.changes ?? []) {
      console.log(`  ${row.key} ${change.field}: ${JSON.stringify(change.from)} -> ${JSON.stringify(change.to)}`)
    }
  }

  await prisma.importRow.deleteMany({ where: { importBatchId: staged.batchId } })
  await prisma.importException.deleteMany({ where: { importBatchId: staged.batchId } })
  await prisma.importBatch.delete({ where: { id: staged.batchId } })
  await app.close()
}

main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
