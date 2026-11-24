/**
 * Applying a real-sized master file.
 *
 * The customer master is about 5,700 rows and the import applied it as 5,700
 * sequential `upsert` calls inside a single transaction. Every one is a round
 * trip, every one holds its row, and the whole thing holds a transaction open
 * for as long as it takes — on a connection from a pool the rest of the API is
 * trying to use. Nothing measured it, so nobody knew whether it took four
 * seconds or forty, and the failure mode when it is forty is a statement
 * timeout half way through a master-data refresh.
 *
 * So: a synthetic file of the real size, applied end to end through the real
 * service against a real database, with a budget on the clock. The budget is
 * deliberately loose — this runs on a laptop and in a container — but it is
 * far tighter than what it replaced.
 */

import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import ExcelJS from 'exceljs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { ImportService } from '../src/imports/import.service'
import { prisma } from './fixtures'

let app: INestApplication
let imports: ImportService

/** How many rows the real customer master carries, near enough. */
const ROWS = 6_000
const CODE = 'PERFIMP'
/*
 * Six times the measured 776 ms, which is loose enough for a laptop under
 * load and nowhere near loose enough to let a per-row upsert back in: that
 * shape took 14.4 seconds to insert the same file, and never finished
 * updating it.
 */
const BUDGET_MS = 5_000

const actor = { id: '', email: 'perf@example.com', displayName: 'Import benchmark', roles: ['SYS_ADMIN'] }

/** A workbook in the shape the customer master arrives in. */
async function workbook(rows: number, edit: (n: number) => Record<string, string>): Promise<Buffer> {
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('Customers')
  const headers = [
    'Customer Code',
    'Customer Name',
    'Street',
    'City',
    'Region',
    'Postal Code',
    'GST Number',
    'E-Mail Address',
  ]
  sheet.addRow(headers)
  for (let n = 0; n < rows; n += 1) {
    const one = edit(n)
    sheet.addRow(headers.map((header) => one[header] ?? ''))
  }
  return Buffer.from(await book.xlsx.writeBuffer())
}

const row = (n: number, name: string) => ({
  'Customer Code': `${CODE}${String(n).padStart(6, '0')}`,
  'Customer Name': name,
  Street: `${n} Industrial Estate`,
  City: 'Mumbai',
  Region: 'MH',
  'Postal Code': '400012',
  'GST Number': '27AABCU9603R1ZM',
  'E-Mail Address': `perf${n}@example.test`,
})

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = moduleRef.createNestApplication()
  await app.init()
  imports = app.get(ImportService)

  const me = await prisma.appUser.findFirst({ select: { id: true } })
  actor.id = me?.id ?? ''
}, 120_000)

afterAll(async () => {
  await prisma.importRow.deleteMany({ where: { batch: { sourceFileName: { startsWith: 'perf-' } } } })
  await prisma.importException.deleteMany({ where: { batch: { sourceFileName: { startsWith: 'perf-' } } } })
  await prisma.importBatch.deleteMany({ where: { sourceFileName: { startsWith: 'perf-' } } })
  await prisma.customer.deleteMany({ where: { sapCustomerCode: { startsWith: CODE } } })
  await app?.close()
}, 120_000)

describe('applying a master file of the real size', () => {
  it(
    `writes ${ROWS} new customers inside ${BUDGET_MS / 1000}s`,
    async () => {
      const file = await workbook(ROWS, (n) => row(n, `PERF CUSTOMER ${n}`))
      const staged = await imports.stage('CUSTOMER', { originalname: 'perf-new.xlsx', buffer: file }, actor)
      expect(staged.acceptedCount).toBe(ROWS)

      const started = Date.now()
      const applied = await imports.apply(staged.batchId, actor)
      const took = Date.now() - started

      expect(applied.rowsWritten).toBe(ROWS)
      expect(await prisma.customer.count({ where: { sapCustomerCode: { startsWith: CODE } } })).toBe(ROWS)
      // eslint-disable-next-line no-console
      console.log(`  ${ROWS} new rows applied in ${took} ms`)
      expect(`${ROWS} new rows: ${took < BUDGET_MS}`).toBe(`${ROWS} new rows: true`)
    },
    240_000,
  )

  /**
   * The commoner case by far. A daily refresh changes a few hundred rows out
   * of six thousand, and the ones that changed are the ones that cost.
   */
  it(
    `updates ${ROWS} existing customers inside ${BUDGET_MS / 1000}s`,
    async () => {
      const file = await workbook(ROWS, (n) => row(n, `PERF CUSTOMER ${n} RENAMED`))
      const staged = await imports.stage('CUSTOMER', { originalname: 'perf-changed.xlsx', buffer: file }, actor)
      expect(staged.acceptedCount).toBe(ROWS)

      const started = Date.now()
      const applied = await imports.apply(staged.batchId, actor)
      const took = Date.now() - started

      expect(applied.rowsWritten).toBe(ROWS)
      const one = await prisma.customer.findFirst({ where: { sapCustomerCode: `${CODE}000001` } })
      expect(one?.name).toBe('PERF CUSTOMER 1 RENAMED')
      // eslint-disable-next-line no-console
      console.log(`  ${ROWS} changed rows applied in ${took} ms`)
      expect(`${ROWS} changed rows: ${took < BUDGET_MS}`).toBe(`${ROWS} changed rows: true`)
    },
    240_000,
  )

  /** Nothing about going faster may change what lands in the row. */
  it('writes the same values it always did', async () => {
    const one = await prisma.customer.findFirst({ where: { sapCustomerCode: `${CODE}000002` } })
    expect({
      city: one?.city,
      state: one?.stateCode,
      pin: one?.pincode,
      gstin: one?.gstin,
      sap: one?.isSapSourced,
      street: one?.addressLines,
    }).toEqual({
      city: 'Mumbai',
      state: '27',
      pin: '400012',
      gstin: '27AABCU9603R1ZM',
      sap: true,
      street: '2 Industrial Estate',
    })
  })
})

describe('and nothing about going faster changed the rules', () => {
  /**
   * A row somebody typed into the app is not the master's to overwrite (AP-1).
   * The per-row upsert matched on the SAP code, which a typed row does not
   * carry, so the rule held by accident rather than by being written down.
   */
  it('leaves a row the master does not own alone', async () => {
    const code = `${CODE}999999`
    await prisma.customer.deleteMany({ where: { sapCustomerCode: code } })
    await prisma.customer.create({
      data: { sapCustomerCode: code, name: 'TYPED BY A PERSON', isSapSourced: false, city: 'Chennai' },
    })

    const file = await workbook(1, () => ({ ...row(999999, 'MASTER SAYS OTHERWISE') }))
    const staged = await imports.stage('CUSTOMER', { originalname: 'perf-adhoc.xlsx', buffer: file }, actor)
    await imports.apply(staged.batchId, actor)

    const after = await prisma.customer.findFirst({ where: { sapCustomerCode: code } })
    expect({ name: after?.name, city: after?.city }).toEqual({ name: 'TYPED BY A PERSON', city: 'Chennai' })
  }, 60_000)

  /** A value with a quote in it is a value, not the end of a string literal. */
  it('writes a name that would break hand-pasted SQL', async () => {
    const code = `${CODE}000003`
    const nasty = "O'BRIEN & SONS, 100% ';DROP TABLE \"Customer\";--"
    const file = await workbook(1, () => ({ ...row(3, nasty) }))
    const staged = await imports.stage('CUSTOMER', { originalname: 'perf-quotes.xlsx', buffer: file }, actor)
    await imports.apply(staged.batchId, actor)

    const after = await prisma.customer.findFirst({ where: { sapCustomerCode: code } })
    expect(after?.name).toBe(nasty)
    expect(await prisma.customer.count({ where: { sapCustomerCode: { startsWith: CODE } } })).toBeGreaterThan(5_000)
  }, 60_000)
})

/**
 * Download it, send it straight back, and lose nothing.
 *
 * The template is the master in the shape the parser reads, so a round trip is
 * the sharpest test there is of whether the two halves agree. The first one
 * reported 3,490 changes out of 5,724 rows, and every cause was real:
 *
 *   · the Region column holds SAP's two-letter abbreviation and the template
 *     wrote the numeric GST code, so every row came back with no state
 *   · unregistered customers were written as DIMS's own word rather than the
 *     master's `URP` marker, so ninety-six became "unknown"
 *   · `Number('')` is 0, a *valid* GST rate — so a product with an HSN and an
 *     empty rate cell read as **zero per cent**, and thirty of them would have
 *     gone onto challans at 0% tax
 *
 * The property asserted here is the one that matters and the one all three
 * broke: **a round trip never empties a field that had something in it**. A
 * proposed change is allowed — the master still holds rows the cleaner would
 * tidy, and saying so is useful — but a value may not go missing.
 */
describe('a template that goes back the way it came', () => {
  for (const dataset of ['CUSTOMER', 'ASSET_REGISTER'] as const) {
    it(
      `loses nothing in ${dataset}`,
      async () => {
        const drawn = await imports.template(dataset)
        const staged = await imports.stage(dataset, { originalname: drawn.fileName, buffer: drawn.bytes }, actor)

        const emptied = staged.preview.flatMap((row) =>
          (row.changes ?? [])
            .filter((change) => (change.from ?? '') !== '' && (change.to ?? '') === '')
            .map((change) => `${row.key} ${change.field}: ${String(change.from)} -> nothing`),
        )
        expect(emptied).toEqual([])

        /*
         * And nothing is refused except a duplicate key, which is the file
         * describing one thing twice — a defect in the master that the round
         * trip is right to surface. The demo inventory list has two: serials
         * 4136 and 624BR860787 each appear against two units.
         */
        const refused = staged.preview
          .filter((row) => row.outcome === 'REJECTED')
          .filter((row) => !/appears more than once/.test(row.message ?? ''))
          .map((row) => `${row.key}: ${row.message ?? 'no reason given'}`)
        expect(refused).toEqual([])

        await prisma.importRow.deleteMany({ where: { importBatchId: staged.batchId } })
        await prisma.importException.deleteMany({ where: { importBatchId: staged.batchId } })
        await prisma.importBatch.delete({ where: { id: staged.batchId } })
      },
      300_000,
    )
  }

  /**
   * The register, straight back, proposes nothing and refuses nothing.
   *
   * One row used to be refused every time: serial 4136, which the file gives
   * to two units on two catalogue numbers. A unit is keyed by its catalogue
   * number and serial now, so those are two units, and every row carries
   * DIMS's own number besides. 624BR860787, on two Finance assets of one
   * catalogue number, never reaches DIMS twice: the seed refuses the second.
   */
  it('proposes no change when the register is already what DIMS holds', async () => {
    const drawn = await imports.template('ASSET_REGISTER')
    const staged = await imports.stage(
      'ASSET_REGISTER',
      { originalname: drawn.fileName, buffer: drawn.bytes },
      actor,
    )
    expect(`${staged.acceptedCount} to change, ${staged.rejectedCount} refused`).toBe('0 to change, 0 refused')

    await prisma.importRow.deleteMany({ where: { importBatchId: staged.batchId } })
    await prisma.importException.deleteMany({ where: { importBatchId: staged.batchId } })
    await prisma.importBatch.delete({ where: { id: staged.batchId } })
  }, 300_000)
})
