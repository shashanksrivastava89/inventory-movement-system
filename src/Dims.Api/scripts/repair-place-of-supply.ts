/**
 * Repair the place of supply on parties whose state code is not their state.
 *
 * DIMS used to derive the place of supply from the recipient's GSTIN and fall
 * back to the address, which is the rule upside down: section 10(1)(a) of the
 * IGST Act puts it where the movement terminates for delivery. The derivation
 * is fixed in `domain/tax.ts placeOfSupplyFor`, but every party stored before
 * that keeps whatever the old rule wrote — and a Chennai address carrying
 * state code 27 taxes the next movement to it as inter-state, so a delivery
 * that never leaves Tamil Nadu prints a single IGST line.
 *
 *   npx tsx scripts/repair-place-of-supply.ts --dry-run
 *   npx tsx scripts/repair-place-of-supply.ts
 *
 * Only master rows are touched. **A challan already drawn is not reopened**:
 * its tax was computed once and stored per line, carrying the rates and the
 * place of supply that stood that day, and a document of record is not
 * rewritten because the rule behind it improved. Those movements are listed at
 * the end instead, because "which challans were taxed under the old rule" is a
 * question somebody will ask and the answer should not require this script to
 * be read.
 *
 * Every change writes an `AuditEvent` with the old value and the new one. A
 * data repair nobody can see afterwards is indistinguishable from data loss.
 */

import { PrismaClient } from '@prisma/client'
import { placeOfSupplyFor, stateNameFor } from '../src/domain/tax'

const prisma = new PrismaClient()
const dryRun = process.argv.includes('--dry-run')

interface Change {
  readonly entityType: string
  readonly entityId: string
  readonly said: string
  readonly from: string
  readonly to: string
}

async function record(changes: readonly Change[]): Promise<void> {
  if (dryRun || changes.length === 0) return
  await prisma.auditEvent.createMany({
    data: changes.map((change) => ({
      entityType: change.entityType,
      entityId: change.entityId,
      action: 'PLACE_OF_SUPPLY_REPAIRED',
      fieldName: 'stateCode',
      oldValue: change.from,
      newValue: change.to,
      actorName: 'repair-place-of-supply',
    })),
  })
}

const describe = (code: string): string => `${stateNameFor(code) ?? 'unknown'} (${code})`

async function repairShipTos(): Promise<Change[]> {
  const rows = await prisma.shipToAddress.findMany({
    select: { id: true, name: true, city: true, state: true, stateCode: true, gstin: true },
  })
  const changes: Change[] = []

  for (const row of rows) {
    const place = placeOfSupplyFor(row)
    // A state DIMS cannot resolve is a separate problem and not one a repair
    // should guess at: leaving it alone keeps it visible.
    if (!place || place.stateCode === row.stateCode) continue
    changes.push({
      entityType: 'ShipToAddress',
      entityId: row.id,
      said: `${row.name} — ${row.city}, ${row.state}`,
      from: row.stateCode,
      to: place.stateCode,
    })
    if (!dryRun) {
      await prisma.shipToAddress.update({ where: { id: row.id }, data: { stateCode: place.stateCode } })
    }
  }
  return changes
}

async function repairCustomers(): Promise<Change[]> {
  /*
   * SAP-sourced rows are not repaired here. Their state comes from the
   * customer master's two-letter Region column and is the import's business
   * (AP-1); rewriting one would be undone by the next import and would hide a
   * disagreement that belongs upstream.
   */
  const rows = await prisma.customer.findMany({
    where: { isSapSourced: false },
    select: { id: true, name: true, city: true, stateCode: true, gstin: true },
  })
  const changes: Change[] = []

  for (const row of rows) {
    const state = stateNameFor(row.stateCode)
    if (!state) continue
    const place = placeOfSupplyFor({ state, gstin: row.gstin })
    if (!place || place.stateCode === row.stateCode) continue
    changes.push({
      entityType: 'Customer',
      entityId: row.id,
      said: `${row.name} — ${row.city}`,
      from: row.stateCode,
      to: place.stateCode,
    })
    if (!dryRun) {
      await prisma.customer.update({ where: { id: row.id }, data: { stateCode: place.stateCode } })
    }
  }
  return changes
}

/** Challans whose stored place of supply is not the state they were sent to. */
async function drawnUnderTheOldRule(): Promise<string[]> {
  const legs = await prisma.movementLeg.findMany({
    where: { challanNumber: { not: null } },
    select: { challanNumber: true, placeOfSupplyState: true, placeOfSupplyCode: true },
    orderBy: { challanDate: 'desc' },
  })
  return legs
    .filter((leg) => {
      const place = placeOfSupplyFor({ state: leg.placeOfSupplyState })
      return place !== null && place.stateCode !== leg.placeOfSupplyCode
    })
    .map((leg) => `${leg.challanNumber} — ${leg.placeOfSupplyState}, taxed against ${describe(leg.placeOfSupplyCode)}`)
}

async function main(): Promise<void> {
  console.log(dryRun ? '\nDry run: showing what would change.\n' : '\nRepairing.\n')

  const shipTos = await repairShipTos()
  const customers = await repairCustomers()
  await record([...shipTos, ...customers])

  for (const change of [...shipTos, ...customers]) {
    console.log(`  ${change.entityType}: ${change.said}`)
    console.log(`    ${describe(change.from)} → ${describe(change.to)}`)
  }

  console.log('')
  console.log(`${shipTos.length} ship-to addresses ${dryRun ? 'would be' : ''} corrected`)
  console.log(`${customers.length} ad-hoc customers ${dryRun ? 'would be' : ''} corrected`)

  const drawn = await drawnUnderTheOldRule()
  if (drawn.length) {
    console.log(`\n${drawn.length} challans were drawn under the old rule. They are left exactly as issued:`)
    for (const line of drawn.slice(0, 40)) console.log(`  ${line}`)
    if (drawn.length > 40) console.log(`  … and ${drawn.length - 40} more`)
    console.log(
      '\nA challan carries the rates and the place of supply that stood the day it\n' +
        'was drawn. Correcting one means cancelling it and drawing another, which is\n' +
        'a decision for the desk and for Finance, not for a repair script.',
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
