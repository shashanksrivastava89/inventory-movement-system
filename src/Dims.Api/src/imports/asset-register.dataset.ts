/**
 * The demo inventory list, taken in -- now that DIMS keeps it.
 *
 * It used to create nothing: a unit's identity was Finance's asset number,
 * which is not in the business's file, so a serial DIMS did not know was an
 * exception rather than a unit. The business asked for DIMS to be the record,
 * so a row is matched on what identifies a unit here and the rest follows:
 *
 *   - `DIMS Unit No` names a unit exactly -- the column the download carries,
 *     so a file that has been through DIMS and back finds every unit it holds,
 *     serial or not. The row may change anything, even the catalogue number
 *     it is filed under.
 *   - Otherwise the catalogue number and serial name one unit, and a pair
 *     DIMS has not got is a new unit -- of a new catalogue number too, where
 *     that is new, made through the same writer as Master data's Add sheet.
 *   - A row with neither speaks for its catalogue number only: the HSN and
 *     the rate, the two columns every row of a catalogue number agrees about.
 *
 * Every unit a row names is resolved to its id when the file is read, and
 * written by that id when it is applied. A blank cell says nothing, never
 * "clear what is stored". Custody is never touched (AP-1): a new unit stands
 * on the shelf at the demo room, and one out on a case stays out on it.
 */

import { Prisma } from '@prisma/client'
import type { CurrentUser } from '../common/identity'
import { categoryFromWord, wordForCategory } from '../domain/demo-inventory-sheet'
import { unitLabel, unitNumberWord } from '../domain/unit-label'
import { chunks, updateFromValues } from '../infrastructure/bulk'
import type { PrismaService, Tx } from '../infrastructure/prisma.service'
import { DIMS_COMPANY_CODE, type MasterUnitsService } from '../admin/master-units.service'

type Values = Record<string, string>
type Change = { field: string; from: string | null; to: string | null }

export interface RegisterCandidate {
  readonly key: string
  readonly values: Values
}

export interface RegisterVerdict {
  readonly outcome: 'NEW' | 'CHANGED' | 'UNCHANGED' | 'REJECTED'
  readonly changes: Change[]
  readonly message?: string | undefined
  /** What the row was matched to, kept with it so the apply writes by id. */
  readonly resolved?: Values | undefined
}

export interface RegisterRow {
  readonly key: string
  readonly outcome: string
  readonly values: Values
}

export interface ApplyContext {
  readonly tx: Tx
  readonly units: MasterUnitsService
  readonly actor: CurrentUser
  readonly fileName: string
}

/** Whether a cell's amount says what is stored. */
function sameAmount(text: string, stored: Prisma.Decimal | null): boolean {
  if (stored === null) return false
  return new Prisma.Decimal(text).equals(stored)
}

/** The HSN and the rate a row gives its catalogue number, against what DIMS holds. */
function productChanges(
  product: { hsnCode: string | null; gstRate: Prisma.Decimal | null } | null,
  values: Values,
): Change[] {
  const out: Change[] = []
  if (values.hsnCode && values.hsnCode !== (product?.hsnCode ?? null)) {
    out.push({ field: 'hsnCode', from: product?.hsnCode ?? null, to: values.hsnCode })
  }
  if (values.gstRate && !(product?.gstRate && sameAmount(values.gstRate, product.gstRate))) {
    out.push({ field: 'gstRate', from: product?.gstRate?.toString() ?? null, to: values.gstRate })
  }
  return out
}

/** A new unit, as the report lists it: everything it will be given. */
function newUnitChanges(values: Values): Change[] {
  const said: [string, string | undefined][] = [
    ['catalogueNumber', values.catalogueNumber],
    ['serialNumber', values.serialNumber],
    ['description', values.description],
    ['category', values.category],
    ['division', values.division],
    ['netBookValue', values.netBookValue],
    ['movementValue', values.movementValue],
  ]
  return said.filter(([, to]) => to).map(([field, to]) => ({ field, from: null, to: to ?? null }))
}

/**
 * What the file would do to each row, and why a refused one is refused.
 *
 * Contradictions inside the file are looked for first -- two rows giving one
 * catalogue number two HSNs, two rows claiming one catalogue number and
 * serial -- because they are the file's to settle, not DIMS's.
 */
export async function registerDiff(
  prisma: PrismaService,
  candidates: readonly RegisterCandidate[],
): Promise<Map<string, RegisterVerdict>> {
  /*
   * What this file says about each catalogue number's rates. A contradiction
   * only when two rows fill the same cell in differently: a blank says nothing.
   */
  const productSays = new Map<string, { hsnCode: string; gstRate: string }>()
  const contradicts = new Set<string>()
  for (const candidate of candidates) {
    const cat = candidate.values.catalogueNumber ?? ''
    const said = { hsnCode: candidate.values.hsnCode ?? '', gstRate: candidate.values.gstRate ?? '' }
    const held = productSays.get(cat)
    if (!held) {
      productSays.set(cat, { ...said })
      continue
    }
    // An HSN is a code, compared as written; a rate is a number, so 18 and 18.0 agree.
    if (said.hsnCode && held.hsnCode && said.hsnCode !== held.hsnCode) contradicts.add(cat)
    if (said.gstRate && held.gstRate && Number(said.gstRate) !== Number(held.gstRate)) contradicts.add(cat)
    for (const field of ['hsnCode', 'gstRate'] as const) {
      if (said[field] && !held[field]) held[field] = said[field]
    }
  }

  const catalogues = [...new Set(candidates.map((c) => c.values.catalogueNumber ?? ''))]
  const numbers = candidates.map((c) => Number(c.values.unitNumber)).filter((n) => Number.isSafeInteger(n) && n > 0)
  const serials = [...new Set(candidates.map((c) => c.values.serialNumber ?? '').filter(Boolean))]

  const [products, units] = await Promise.all([
    prisma.product.findMany({
      where: { catalogueNumber: { in: catalogues } },
      select: { id: true, catalogueNumber: true, hsnCode: true, gstRate: true },
    }),
    prisma.demoAsset.findMany({
      where: { OR: [{ unitNumber: { in: numbers } }, { serialNumber: { in: serials }, isActive: true }] },
      select: {
        id: true,
        unitNumber: true,
        assetNumber: true,
        isActive: true,
        serialNumber: true,
        description1: true,
        category: true,
        division: true,
        netBookValue: true,
        valueForMovement: true,
        productId: true,
        product: { select: { catalogueNumber: true } },
      },
    }),
  ])
  const byCatalogue = new Map(products.map((one) => [one.catalogueNumber, one]))
  const byNumber = new Map(units.map((one) => [one.unitNumber, one]))
  const byPair = new Map(
    units.filter((one) => one.isActive && one.serialNumber).map((one) => [`${one.productId}|${one.serialNumber}`, one]),
  )

  /** Which row of this file has claimed a catalogue number and serial. */
  const claimed = new Map<string, string>()
  const result = new Map<string, RegisterVerdict>()

  for (const candidate of candidates) {
    const values = candidate.values
    const cat = values.catalogueNumber ?? ''
    const serial = values.serialNumber ?? ''
    const unitNumber = Number(values.unitNumber) || null

    if (contradicts.has(cat)) {
      result.set(candidate.key, {
        outcome: 'REJECTED',
        changes: [],
        message: `This file gives catalogue number ${cat} more than one HSN or rate. Which is right has to be settled before any of its rows can be applied.`,
      })
      continue
    }

    const product = byCatalogue.get(cat) ?? null
    const target = product ? { productId: product.id, newProduct: '' } : { productId: '', newProduct: 'yes' }

    // A row that names no unit speaks for its catalogue number only.
    if (!unitNumber && !serial) {
      if (!product) {
        result.set(candidate.key, {
          outcome: 'REJECTED',
          changes: [],
          message: `With no serial and no DIMS unit number this row cannot say which unit it is, and DIMS does not carry catalogue number ${cat}. Give it a serial, or add the unit on Master data.`,
        })
        continue
      }
      const changes = productChanges(product, values)
      result.set(candidate.key, {
        outcome: changes.length ? 'CHANGED' : 'UNCHANGED',
        changes,
        resolved: target,
      })
      continue
    }

    // Which unit, if DIMS has it.
    let unit: (typeof units)[number] | null = null
    if (unitNumber) {
      unit = byNumber.get(unitNumber) ?? null
      if (!unit) {
        result.set(candidate.key, {
          outcome: 'REJECTED',
          changes: [],
          message: `DIMS has no unit ${unitNumberWord(unitNumber)}. Leave the DIMS Unit No blank for a unit DIMS has not got yet.`,
        })
        continue
      }
      if (!unit.isActive) {
        result.set(candidate.key, {
          outcome: 'REJECTED',
          changes: [],
          message: `${unitNumberWord(unitNumber)} was retired, so a file cannot change it.`,
        })
        continue
      }
    } else if (product) {
      unit = byPair.get(`${product.id}|${serial}`) ?? null
    }

    // The catalogue number and serial it ends up as must be nobody else's: in DIMS, or earlier in this file.
    const finalSerial = serial || unit?.serialNumber || ''
    if (finalSerial) {
      const holder = product ? byPair.get(`${product.id}|${finalSerial}`) : undefined
      if (holder && holder.id !== unit?.id) {
        result.set(candidate.key, {
          outcome: 'REJECTED',
          changes: [],
          message: `${cat} · ${finalSerial} is already another unit, ${unitLabel(holder)}${holder.assetNumber ? ` (asset ${holder.assetNumber})` : ` (${unitNumberWord(holder.unitNumber)})`}. A serial names one unit of its catalogue number.`,
        })
        continue
      }
      const pair = `${cat}|${finalSerial}`
      const earlier = claimed.get(pair)
      if (earlier && earlier !== candidate.key) {
        result.set(candidate.key, {
          outcome: 'REJECTED',
          changes: [],
          message: `${cat} · ${finalSerial} is claimed by another row of this file, ${earlier}. A serial names one unit of its catalogue number.`,
        })
        continue
      }
      claimed.set(pair, candidate.key)
    }

    if (!unit) {
      const alsoOn = units.find(
        (one) => one.isActive && one.serialNumber === serial && one.product.catalogueNumber !== cat,
      )
      const notes = [
        product ? null : `Catalogue number ${cat} is new to DIMS and comes in with this unit.`,
        alsoOn ? `Serial ${serial} is also on catalogue number ${alsoOn.product.catalogueNumber}.` : null,
      ].filter(Boolean)
      result.set(candidate.key, {
        outcome: 'NEW',
        changes: [...newUnitChanges(values), ...productChanges(product, values).filter(() => product !== null)],
        message: notes.length ? notes.join(' ') : undefined,
        resolved: target,
      })
      continue
    }

    const changes: Change[] = [...productChanges(product, values)]
    if (cat !== unit.product.catalogueNumber) {
      changes.push({ field: 'catalogueNumber', from: unit.product.catalogueNumber, to: cat })
    }
    if (serial && serial !== unit.serialNumber) changes.push({ field: 'serialNumber', from: unit.serialNumber, to: serial })
    if (values.description && values.description !== unit.description1) {
      changes.push({ field: 'description', from: unit.description1, to: values.description })
    }
    if (values.category && categoryFromWord(values.category) !== unit.category) {
      changes.push({ field: 'category', from: wordForCategory(unit.category), to: values.category })
    }
    if (values.division && values.division !== unit.division) {
      changes.push({ field: 'division', from: unit.division, to: values.division })
    }
    if (values.netBookValue && !sameAmount(values.netBookValue, unit.netBookValue)) {
      changes.push({ field: 'netBookValue', from: unit.netBookValue.toString(), to: values.netBookValue })
    }
    if (values.movementValue && !sameAmount(values.movementValue, unit.valueForMovement)) {
      changes.push({ field: 'movementValue', from: unit.valueForMovement?.toString() ?? null, to: values.movementValue })
    }
    result.set(candidate.key, {
      outcome: changes.length ? 'CHANGED' : 'UNCHANGED',
      changes,
      message: product ? undefined : `Catalogue number ${cat} is new to DIMS and comes in with this unit.`,
      resolved: { ...target, unitId: unit.id },
    })
  }
  return result
}

/**
 * Writes what was accepted, in the order the facts depend on each other: new
 * catalogue numbers, then rates, then the units DIMS has, then the ones it
 * has not.
 */
export async function applyRegister(rows: readonly RegisterRow[], context: ApplyContext): Promise<number> {
  const { tx } = context
  let written = 0

  // 1. Catalogue numbers DIMS has not got, through the one writer. The rates
  //    come from the first of their rows that has them.
  const firstOf = new Map<string, RegisterRow>()
  for (const row of rows) {
    if (row.values.newProduct !== 'yes') continue
    const cat = row.values.catalogueNumber ?? ''
    const held = firstOf.get(cat)
    if (!held || (!held.values.hsnCode && row.values.hsnCode)) firstOf.set(cat, row)
  }
  const made = new Map<string, string>()
  for (const [cat, row] of firstOf) {
    const product = await context.units.createProductInTx(
      tx,
      {
        catalogueNumber: cat,
        description: row.values.description || cat,
        hsnCode: row.values.hsnCode || null,
        gstRate: row.values.gstRate || null,
      },
      context.actor,
      `Demo inventory list, ${context.fileName}`,
    )
    made.set(cat, product.id)
    written += 1
  }
  const productOf = (row: RegisterRow) => row.values.productId || made.get(row.values.catalogueNumber ?? '') || ''

  // 2. Rates of catalogue numbers DIMS already had -- merged per catalogue
  //    number first, so which of its rows the database met first cannot matter.
  const rates = new Map<string, { hsnCode: string; gstRate: string }>()
  for (const row of rows) {
    if (row.values.newProduct === 'yes' || (!row.values.hsnCode && !row.values.gstRate)) continue
    const cat = row.values.catalogueNumber ?? ''
    const held = rates.get(cat) ?? { hsnCode: '', gstRate: '' }
    rates.set(cat, { hsnCode: held.hsnCode || row.values.hsnCode || '', gstRate: held.gstRate || row.values.gstRate || '' })
  }
  written += await updateFromValues(tx, {
    table: 'Product',
    keyColumn: 'catalogueNumber',
    touch: 'gstRateAsOf',
    columns: [{ name: 'hsnCode', keep: true }, { name: 'gstRate', as: 'numeric', keep: true }, { name: 'hsnSource' }],
    rows: [...rates].map(([cat, said]) => ({
      key: cat,
      values: [said.hsnCode || null, said.gstRate || null, `Demo inventory list, ${context.fileName}`],
    })),
  })

  // 3. Units DIMS has, by the id they were matched to when the file was read.
  const known = rows.filter((row) => row.values.unitId)
  written += await updateFromValues(tx, {
    table: 'DemoAsset',
    keyColumn: 'id',
    touch: 'updatedAt',
    columns: [
      { name: 'productId', keep: true },
      { name: 'inventoryNumber', keep: true },
      { name: 'serialNumber', keep: true },
      { name: 'serialNumberRaw', keep: true },
      { name: 'isSerialised', as: 'boolean', keep: true },
      { name: 'description1', keep: true },
      { name: 'category', as: '"AssetCategory"', keep: true },
      { name: 'division', as: '"Division"', keep: true },
      { name: 'netBookValue', as: 'numeric', keep: true },
      // What this unit moves at: the column is older than the register's name for it.
      { name: 'nilValueSubstitute', as: 'numeric', keep: true },
    ],
    rows: known.map((row) => {
      const v = row.values
      return {
        key: v.unitId ?? '',
        values: [
          productOf(row) || null,
          v.catalogueNumber || null,
          v.serialNumber || null,
          v.serialNumber || null,
          v.serialNumber ? 'true' : null,
          v.description || null,
          v.category ? categoryFromWord(v.category) : null,
          v.division || null,
          v.netBookValue || null,
          v.movementValue || null,
        ],
      }
    }),
  })

  // 4. Units DIMS has not got, on the shelf at the demo room.
  const fresh = rows.filter((row) => row.outcome === 'NEW')
  if (fresh.length) {
    const origin = await tx.location.findFirstOrThrow({ where: { isOriginWarehouse: true }, select: { id: true } })
    for (const slice of chunks(fresh, 500)) {
      const created = await tx.demoAsset.createManyAndReturn({
        data: slice.map((row) => {
          const v = row.values
          return {
            companyCode: DIMS_COMPANY_CODE,
            assetNumber: null,
            description1: v.description || v.catalogueNumber || '',
            serialNumber: v.serialNumber || null,
            serialNumberRaw: v.serialNumber || null,
            inventoryNumber: v.catalogueNumber || null,
            productId: productOf(row),
            division: (v.division || null) as 'LSG' | 'CDG' | null,
            category: (v.category ? categoryFromWord(v.category) : null) ?? 'INSTRUMENT',
            isSerialised: Boolean(v.serialNumber),
            netBookValue: new Prisma.Decimal(v.netBookValue || 0),
            valueForMovement: v.movementValue ? new Prisma.Decimal(v.movementValue) : null,
          }
        }),
        select: { id: true },
      })
      await tx.assetStatus.createMany({
        data: created.map((one) => ({ assetId: one.id, status: 'AVAILABLE' as const, currentLocationId: origin.id })),
      })
      await tx.assetStatusHistory.createMany({
        data: created.map((one) => ({
          assetId: one.id,
          toStatus: 'AVAILABLE' as const,
          toLocationId: origin.id,
          reason: `Added by the import of ${context.fileName}`,
          actorUserId: context.actor.id,
        })),
      })
      written += created.length
    }
  }
  return written
}
