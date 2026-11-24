/**
 * Download the master, send it straight back, change nothing.
 *
 * The property that makes a master file safe to hand out. A template whose
 * columns have drifted from the parser is a file that uploads cleanly and
 * rejects every row; one whose *values* have drifted is worse, because it
 * uploads cleanly and rewrites rows nobody touched.
 *
 * This walks the real service: template → stage → diff, against the seeded
 * database, so it fails if either half of the mould moves. And because DIMS
 * keeps the demo inventory now, it walks the three steps a file takes --
 * read and judged, accepted where it passed, the refused rows handed back --
 * with the business's own file as well as with one that has been through DIMS.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import ExcelJS from 'exceljs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { DEMO_INVENTORY_HEADERS, DEMO_INVENTORY_SHEET, DIMS_UNIT_COLUMN } from '../src/domain/demo-inventory-sheet'
import { unitNumberWord } from '../src/domain/unit-label'
import { prisma } from './fixtures'

const DESK = 'jorja_dornan@example.com'
const as = (email: string) => ({ 'x-dims-dev-user': email })

let app: INestApplication
let http: ReturnType<typeof request>
const batches: string[] = []

beforeAll(async () => {
  const built = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = built.createNestApplication()
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  await app.init()
  http = request(app.getHttpServer())
}, 90_000)

/** What this file makes and moves, by catalogue number, so it can take it away again. */
const MINE = { product: { catalogueNumber: { startsWith: 'TST-IMP-' } } }

async function clearMine() {
  await prisma.assetStatusHistory.deleteMany({ where: { asset: MINE } })
  await prisma.assetStatus.deleteMany({ where: { asset: MINE } })
  await prisma.demoAsset.deleteMany({ where: MINE })
  await prisma.product.deleteMany({ where: { catalogueNumber: { startsWith: 'TST-IMP-' } } })
}

afterAll(async () => {
  if (batches.length) {
    await prisma.importRow.deleteMany({ where: { importBatchId: { in: batches } } })
    await prisma.importException.deleteMany({ where: { importBatchId: { in: batches } } })
    await prisma.importBatch.deleteMany({ where: { id: { in: batches } } })
  }
  await clearMine()
  await app.close()
})

/** A workbook in the register's shape, from rows of cells by header. */
async function workbook(headers: readonly string[], rows: readonly Record<string, string | number>[]): Promise<Buffer> {
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet(DEMO_INVENTORY_SHEET)
  sheet.addRow([...headers])
  for (const row of rows) sheet.addRow(headers.map((header) => row[header] ?? ''))
  return Buffer.from(await book.xlsx.writeBuffer())
}

async function stage(file: Buffer, name: string) {
  const staged = await http
    .post('/api/imports')
    .set(as(DESK))
    .field('sourceType', 'ASSET_REGISTER')
    .attach('file', file, {
      filename: name,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    .expect(201)
  batches.push(staged.body.batchId as string)
  return staged.body as {
    batchId: string
    acceptedCount: number
    rejectedCount: number
    newCount: number
    preview: { rowNumber: number; key: string; outcome: string; message: string | null; changes: { field: string; to: string }[] }[]
  }
}

/** The business's own ten columns: their file, with no DIMS numbers in it. */
const THEIRS = DEMO_INVENTORY_HEADERS.filter((header) => header !== DIMS_UNIT_COLUMN)

async function downloadTemplate(): Promise<Buffer> {
  // `responseType('blob')` or supertest parses the workbook as JSON and hands
  // back an object, which is not a spreadsheet.
  const response = await http
    .get('/api/imports/datasets/ASSET_REGISTER/template')
    .set(as(DESK))
    .responseType('blob')
    .expect(200)
  return response.body as Buffer
}

describe('the demo inventory list, out and back', () => {
  it('hands back the business’s own shape, with DIMS’s number after it', async () => {
    const book = new ExcelJS.Workbook()
    await book.xlsx.load((await downloadTemplate()) as never)
    const sheet = book.worksheets[0]!

    expect(sheet.name).toBe(DEMO_INVENTORY_SHEET)
    const headers: string[] = []
    sheet.getRow(1).eachCell({ includeEmpty: false }, (cell) => headers.push(String(cell.value ?? '')))
    expect(headers).toEqual([...DEMO_INVENTORY_HEADERS])
    expect(headers.at(-1)).toBe(DIMS_UNIT_COLUMN)
    expect(sheet.rowCount).toBeGreaterThan(100)

    // Every row names its unit, serial or not.
    const numberColumn = headers.indexOf(DIMS_UNIT_COLUMN) + 1
    const blank: number[] = []
    for (let n = 2; n <= sheet.rowCount; n += 1) {
      if (!/^DIMS-\d{5}$/.test(String(sheet.getRow(n).getCell(numberColumn).value ?? ''))) blank.push(n)
    }
    expect(`rows with no DIMS number: ${blank.length}`).toBe('rows with no DIMS number: 0')
  }, 60_000)

  /**
   * The one that matters: nothing is *applied*, because every value the file
   * carries is the value DIMS wrote into it.
   *
   * And it comes back clean now, which it never used to. It was nine refusals
   * once -- eight units the register could not name and one serial on two
   * units -- then one: serial 4136, on two catalogue numbers. The key is the
   * catalogue number and the serial together now, so that pair is two units
   * and both are right; and every row carries DIMS's number, so a unit with
   * no serial is named as exactly as one with.
   */
  it('proposes no change when it is sent back untouched', async () => {
    const staged = await http
      .post('/api/imports')
      .set(as(DESK))
      .field('sourceType', 'ASSET_REGISTER')
      .attach('file', await downloadTemplate(), {
        filename: 'demo-inventory.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
      .expect(201)

    batches.push(staged.body.batchId as string)

    expect(`to apply: ${staged.body.acceptedCount}`).toBe('to apply: 0')
    expect(staged.body.unchangedCount).toBeGreaterThan(300)

    const refused = (staged.body.preview as { outcome: string; message: string }[]).filter(
      (row) => row.outcome === 'REJECTED',
    )

    /*
     * There were eight units DIMS held with no catalogue number and no
     * inventory number either — instruments worth lakhs, a DG-700 and an LC-100
     * Quest among them, that the file had no way to name. v3 gives every row
     * one, so there are none.
     */
    const unnameable = refused.filter((row) => row.message === 'No catalogue number on this row.')
    expect(`units the register cannot name: ${unnameable.length}`).toBe('units the register cannot name: 0')
    expect(refused.map((row) => row.message)).toEqual([])
  }, 120_000)

  /** And it does notice a real edit, or the test above proves nothing. */
  it('sees a value somebody actually changed', async () => {
    const book = new ExcelJS.Workbook()
    await book.xlsx.load((await downloadTemplate()) as never)
    const sheet = book.worksheets[0]!

    /*
     * A row with both a catalogue number and a serial.
     *
     * Only a serial lets a row set a unit's own values, and only a catalogue
     * number lets DIMS find the product — the eight rows that have one and not
     * the other are refused, and editing one of those would prove nothing.
     */
    const catalogueColumn = DEMO_INVENTORY_HEADERS.indexOf('Product Catalouge no') + 1
    const serialColumn = DEMO_INVENTORY_HEADERS.indexOf('Machine Serial Number') + 1
    const valueColumn = DEMO_INVENTORY_HEADERS.indexOf('Value for Movement ') + 1
    const said = (n: number, column: number) => String(sheet.getRow(n).getCell(column).value ?? '').trim()

    let edited = 0
    for (let n = 2; n <= sheet.rowCount && !edited; n += 1) {
      if (!said(n, serialColumn) || !said(n, catalogueColumn)) continue
      sheet.getRow(n).getCell(valueColumn).value = 4321
      edited = n
    }
    expect(edited).toBeGreaterThan(1)

    const staged = await http
      .post('/api/imports')
      .set(as(DESK))
      .field('sourceType', 'ASSET_REGISTER')
      .attach('file', Buffer.from(await book.xlsx.writeBuffer()), {
        filename: 'demo-inventory-edited.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
      .expect(201)

    batches.push(staged.body.batchId as string)
    expect(`to apply: ${staged.body.acceptedCount}`).toBe('to apply: 1')

    const changed = (staged.body.preview as { outcome: string; changes: { field: string; to: string }[] }[]).find(
      (row) => row.outcome === 'CHANGED',
    )
    expect(changed?.changes).toEqual([
      { field: 'movementValue', from: expect.anything(), to: '4321' },
    ])

    /*
     * And it applies. Every changed unit row used to crash here: the bulk
     * writer refused the casts to the schema's own enums, so staging showed a
     * clean diff and pressing Apply was a 500.
     */
    const serial = said(edited, serialColumn)
    const before = await prisma.demoAsset.findFirstOrThrow({
      where: { serialNumber: serial, product: { catalogueNumber: said(edited, catalogueColumn) } },
      select: { id: true, valueForMovement: true },
    })
    try {
      const applied = await http.post(`/api/imports/${staged.body.batchId}/apply`).set(as(DESK)).expect(201)
      expect(applied.body).toMatchObject({ status: 'APPLIED', refused: 0 })
      const after = await prisma.demoAsset.findUniqueOrThrow({ where: { id: before.id }, select: { valueForMovement: true } })
      expect(after.valueForMovement?.toString()).toBe('4321')
    } finally {
      await prisma.demoAsset.update({ where: { id: before.id }, data: { valueForMovement: before.valueForMovement } })
    }
  }, 120_000)
})

describe('the business’s own file, which knows no DIMS numbers', () => {
  let unitNumber = 0

  beforeAll(async () => {
    await clearMine()
    const product = await prisma.product.create({
      data: { catalogueNumber: 'TST-IMP-1', description: 'A THING ON THE LIST', hsnCode: '90275090', gstRate: 18 },
    })
    await prisma.product.create({ data: { catalogueNumber: 'TST-IMP-2', description: 'ANOTHER THING' } })
    const unit = await prisma.demoAsset.create({
      data: {
        companyCode: '3006',
        description1: 'A THING ON THE LIST',
        serialNumber: 'TSTIMP1',
        productId: product.id,
        inventoryNumber: 'TST-IMP-1',
        division: 'LSG',
        netBookValue: 0,
        valueForMovement: 10000,
      },
    })
    unitNumber = unit.unitNumber
  })

  const row = (over: Record<string, string | number>) => ({
    'Product Catalouge no': 'TST-IMP-1',
    'Product Description': 'A THING ON THE LIST',
    Category: 'Instrument',
    Division: 'LSG',
    'Currency Key': 'INR',
    ...over,
  })

  it('judges every row, adds what DIMS has not got, and hands back what it refused', async () => {
    const file = await workbook(THEIRS, [
      row({ 'Machine Serial Number': 'TSTIMP1', 'Value for Movement ': 12000 }), // changes a unit DIMS has
      row({ 'Machine Serial Number': 'TSTIMP2' }), // a unit DIMS has not got
      row({
        'Product Catalouge no': 'TST-IMP-NEW',
        'Product Description': 'A NEW THING',
        'Machine Serial Number': 'TSTNEW1',
        HSN: '84714190',
        'iGST Rate': 18,
      }), // and of a catalogue number DIMS has not got
      row({ 'Machine Serial Number': '' }), // speaks for TST-IMP-1 only
      row({ 'Product Catalouge no': 'TST-IMP-NOPE', 'Machine Serial Number': '' }), // names no unit of anything
      row({ 'Machine Serial Number': 'TSTIMP2' }), // twice in one file
      row({ 'Machine Serial Number': 'TSTIMP3', Division: 'XYZ' }), // a division that is not one
    ])
    const staged = await stage(file, 'register-theirs.xlsx')

    const by = (n: number) => staged.preview.find((one) => one.rowNumber === n)
    expect(by(2)).toMatchObject({ outcome: 'CHANGED', changes: [{ field: 'movementValue', to: '12000' }] })
    expect(by(3)).toMatchObject({ outcome: 'NEW' })
    expect(by(4)).toMatchObject({ outcome: 'NEW' })
    expect(by(4)?.message).toContain('new to DIMS')
    expect(by(6)?.outcome).toBe('REJECTED')
    expect(by(6)?.message).toContain('cannot say which unit')
    expect(by(7)?.message).toContain('appears more than once')
    expect(by(8)?.message).toContain('is not a division')
    expect({ accepted: staged.acceptedCount, added: staged.newCount, refused: staged.rejectedCount }).toEqual({
      accepted: 3,
      added: 2,
      refused: 3,
    })

    const applied = await http.post(`/api/imports/${staged.batchId}/apply`).set(as(DESK)).expect(201)
    expect(applied.body).toMatchObject({ status: 'PARTIALLY_APPLIED', refused: 3 })

    const added = await prisma.demoAsset.findFirstOrThrow({
      where: { serialNumber: 'TSTIMP2', product: { catalogueNumber: 'TST-IMP-1' } },
      include: { status: true },
    })
    const home = await prisma.location.findFirstOrThrow({ where: { isOriginWarehouse: true } })
    expect(added).toMatchObject({ assetNumber: null, isActive: true })
    expect(added.status).toMatchObject({ status: 'AVAILABLE', currentLocationId: home.id })

    const made = await prisma.product.findUniqueOrThrow({ where: { catalogueNumber: 'TST-IMP-NEW' } })
    expect(made).toMatchObject({ description: 'A NEW THING', hsnCode: '84714190', hsnSource: 'Demo inventory list, register-theirs.xlsx' })

    const moved = await prisma.demoAsset.findFirstOrThrow({ where: { unitNumber } })
    expect(moved.valueForMovement?.toString()).toBe('12000')

    // The refused rows, in the file's own columns, with a Why and the cells as typed.
    const back = await http
      .get(`/api/imports/${staged.batchId}/rejected`)
      .set(as(DESK))
      .responseType('blob')
      .expect(200)
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(back.body as never)
    const sheet = book.worksheets[0]!
    const headers: string[] = []
    sheet.getRow(1).eachCell({ includeEmpty: false }, (cell) => headers.push(String(cell.value ?? '')))
    expect(headers).toEqual([...DEMO_INVENTORY_HEADERS, 'Why'])
    expect(sheet.rowCount).toBe(4)
    const divisionColumn = headers.indexOf('Division') + 1
    const whyColumn = headers.indexOf('Why') + 1
    const last = sheet.getRow(4)
    expect(String(last.getCell(divisionColumn).value)).toBe('XYZ')
    expect(String(last.getCell(whyColumn).value)).toMatch(/^Row 8: /)
  }, 120_000)

  it('moves a unit it names by DIMS number to another catalogue number', async () => {
    const file = await workbook(DEMO_INVENTORY_HEADERS, [
      row({ 'Product Catalouge no': 'TST-IMP-2', 'Machine Serial Number': 'TSTIMP1', [DIMS_UNIT_COLUMN]: unitNumberWord(unitNumber) }),
      row({ 'Machine Serial Number': 'TSTX', [DIMS_UNIT_COLUMN]: 'DIMS-99999' }),
      row({ 'Machine Serial Number': 'TSTY', [DIMS_UNIT_COLUMN]: 'forty-two' }),
    ])
    const staged = await stage(file, 'register-moved.xlsx')
    const by = (n: number) => staged.preview.find((one) => one.rowNumber === n)
    expect(by(2)?.outcome).toBe('CHANGED')
    expect(by(2)?.changes).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'catalogueNumber', to: 'TST-IMP-2' })]))
    expect(by(3)?.message).toContain('DIMS has no unit DIMS-99999')
    expect(by(4)?.message).toContain('is not a DIMS unit number')

    await http.post(`/api/imports/${staged.batchId}/apply`).set(as(DESK)).expect(201)
    const moved = await prisma.demoAsset.findFirstOrThrow({ where: { unitNumber }, include: { product: true } })
    expect(moved.product.catalogueNumber).toBe('TST-IMP-2')
    expect(moved.inventoryNumber).toBe('TST-IMP-2')
  }, 120_000)

  it('refuses a serial that would be a second unit of one catalogue number', async () => {
    const file = await workbook(DEMO_INVENTORY_HEADERS, [
      // TSTIMP2 is a unit of TST-IMP-1 now; renaming DIMS's other unit to it collides.
      row({ 'Product Catalouge no': 'TST-IMP-1', 'Machine Serial Number': 'TSTIMP2', [DIMS_UNIT_COLUMN]: unitNumberWord(unitNumber) }),
    ])
    const staged = await stage(file, 'register-collides.xlsx')
    expect(staged.preview[0]?.outcome).toBe('REJECTED')
    expect(staged.preview[0]?.message).toContain('is already another unit')
  }, 120_000)

  it('discards a file somebody says no to, and will not apply it afterwards', async () => {
    const staged = await stage(await workbook(THEIRS, [row({ 'Machine Serial Number': 'TSTIMP9' })]), 'register-no.xlsx')
    await http.post(`/api/imports/${staged.batchId}/discard`).set(as(DESK)).expect(201)
    const batch = await prisma.importBatch.findUniqueOrThrow({ where: { id: staged.batchId } })
    expect(batch.status).toBe('REJECTED')

    const refused = await http.post(`/api/imports/${staged.batchId}/apply`).set(as(DESK)).expect(409)
    expect(refused.body).toMatchObject({ code: 'IMPORT_NOT_STAGED' })
    await http.post(`/api/imports/${staged.batchId}/discard`).set(as(DESK)).expect(409)
    expect(await prisma.demoAsset.count({ where: { serialNumber: 'TSTIMP9' } })).toBe(0)
  }, 120_000)

  it('lists every column a file may carry, and which it must', async () => {
    const found = await http.get('/api/imports/datasets').set(as(DESK)).expect(200)
    const register = (found.body as { code: string; columns: string[]; requiredColumns: string[] }[]).find(
      (one) => one.code === 'ASSET_REGISTER',
    )
    expect(register?.columns).toEqual([...DEMO_INVENTORY_HEADERS])
    expect(register?.requiredColumns).toEqual(['Product Catalouge no'])
  })
})
