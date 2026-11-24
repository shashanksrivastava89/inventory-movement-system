/**
 * Repair what is already stored.
 *
 * A cleaner that only runs on the way in leaves every existing row wrong for
 * ever — and these rows are read by people today: `"PEEK TUBING GREEN
 * 0.03""ID"` is the heading of a request page, and `Gandiprt,Hyderabad` is why
 * a Hyderabad customer can never be matched to Hyderabad stock.
 *
 *   npx tsx scripts/repair-master-text.ts --dry-run
 *   npx tsx scripts/repair-master-text.ts
 *
 * A script rather than SQL in a migration, for two reasons. The rules live in
 * `domain/text-clean.ts` and are tested there, and re-implementing them in SQL
 * would be a second set with no test. And every change writes an `AuditEvent`
 * with the old value and the new one, because a data repair nobody can see
 * afterwards is indistinguishable from data loss.
 */

import { PrismaClient } from '@prisma/client'
import { cleanText, splitCityLocality } from '../src/domain/text-clean'

const prisma = new PrismaClient()
const dryRun = process.argv.includes('--dry-run')

interface Change {
  readonly entityType: string
  readonly entityId: string
  readonly fieldName: string
  readonly from: string | null
  readonly to: string | null
}

async function record(changes: readonly Change[]): Promise<void> {
  if (dryRun || changes.length === 0) return
  await prisma.auditEvent.createMany({
    data: changes.map((change) => ({
      entityType: change.entityType,
      entityId: change.entityId,
      action: 'MASTER_TEXT_REPAIRED',
      fieldName: change.fieldName,
      oldValue: change.from,
      newValue: change.to,
      actorName: 'repair-master-text',
    })),
  })
}

async function repairProducts(): Promise<number> {
  const rows = await prisma.product.findMany({ select: { id: true, catalogueNumber: true, description: true } })
  const changes: Change[] = []

  for (const row of rows) {
    const fixed = cleanText(row.description)
    if (fixed === row.description || !fixed) continue
    changes.push({
      entityType: 'Product',
      entityId: row.id,
      fieldName: 'description',
      from: row.description,
      to: fixed,
    })
    console.log(`  ${row.catalogueNumber}\n    was  ${JSON.stringify(row.description)}\n    now  ${JSON.stringify(fixed)}`)
    if (!dryRun) await prisma.product.update({ where: { id: row.id }, data: { description: fixed } })
  }

  await record(changes)
  return changes.length
}

async function repairAssets(): Promise<number> {
  const rows = await prisma.demoAsset.findMany({ select: { id: true, assetNumber: true, description1: true } })
  const changes: Change[] = []

  for (const row of rows) {
    const fixed = cleanText(row.description1)
    if (fixed === row.description1 || !fixed) continue
    changes.push({
      entityType: 'DemoAsset',
      entityId: row.id,
      fieldName: 'description1',
      from: row.description1,
      to: fixed,
    })
    console.log(`  ${row.assetNumber}\n    was  ${JSON.stringify(row.description1)}\n    now  ${JSON.stringify(fixed)}`)
    if (!dryRun) await prisma.demoAsset.update({ where: { id: row.id }, data: { description1: fixed } })
  }

  await record(changes)
  return changes.length
}

async function repairCustomerCities(): Promise<number> {
  /*
   * Every row, not just the ones with a comma: 545 of them glue the state on
   * with a space instead ("GUWAHATI ASSAM"), and the first version of this
   * script looked only for the comma and left all of those alone.
   */
  const rows = await prisma.customer.findMany({
    where: { city: { not: null } },
    select: { id: true, sapCustomerCode: true, name: true, city: true, locality: true },
  })
  const changes: Change[] = []
  let moved = 0

  for (const row of rows) {
    const where = splitCityLocality(row.city)
    if (!where.city || where.city === row.city) continue

    changes.push({
      entityType: 'Customer',
      entityId: row.id,
      fieldName: 'city',
      from: row.city,
      to: where.city,
    })
    if (where.locality && where.locality !== row.locality) {
      changes.push({
        entityType: 'Customer',
        entityId: row.id,
        fieldName: 'locality',
        from: row.locality,
        to: where.locality,
      })
    }
    moved += 1
    if (!dryRun) {
      await prisma.customer.update({
        where: { id: row.id },
        data: { city: where.city, ...(where.locality ? { locality: where.locality } : {}) },
      })
    }
  }

  await record(changes)
  return moved
}

async function main(): Promise<void> {
  console.log(dryRun ? '\nDry run: showing what would change.\n' : '\nRepairing.\n')

  console.log('Product descriptions')
  const products = await repairProducts()
  console.log(`  ${products} ${dryRun ? 'would change' : 'changed'}\n`)

  console.log('Asset descriptions')
  const assets = await repairAssets()
  console.log(`  ${assets} ${dryRun ? 'would change' : 'changed'}\n`)

  console.log('Customer cities holding more than a city')
  const cities = await repairCustomerCities()
  console.log(`  ${cities} ${dryRun ? 'would change' : 'changed'}\n`)

  if (!dryRun) {
    console.log('Every change is an AuditEvent with action MASTER_TEXT_REPAIRED, carrying the old value.\n')
  }
}

main()
  .catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => void prisma.$disconnect())
