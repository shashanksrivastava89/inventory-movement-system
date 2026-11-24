/**
 * The approval matrix, taken in through the import like any master file.
 *
 * The seed has already applied the newest version (v3, where the Sales Admin
 * column became sa_india@), so it again changes nothing. A version that moves
 * one requester to another manager and drops another requester changes one
 * route and retires the other — and the newest put back restores both.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import ExcelJS from 'exceljs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AppModule } from '../src/app.module'
import { APPROVAL_MATRIX_HEADERS } from '../src/domain/approval-matrix-sheet'
import { prisma } from './fixtures'

const IT = 'shashank_srivastava@example.com'
const DESK = 'gogan.boylan@example.com'
const as = (email: string) => ({ 'x-dims-dev-user': email })
const NEWEST = join(process.cwd(), '..', '..', 'master-data', 'approval-matrix', 'Approval_Matrix_v3_2026-09-24.xlsx')

let app: INestApplication
let http: ReturnType<typeof request>

beforeAll(async () => {
  const built = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = built.createNestApplication()
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  await app.init()
  http = request(app.getHttpServer())
}, 60_000)

afterAll(async () => {
  await app.close()
})

const stage = (bytes: Buffer, email = IT) =>
  http
    .post('/api/imports')
    .set(as(email))
    .field('sourceType', 'APPROVAL_MATRIX')
    .attach('file', bytes, {
      filename: 'matrix.xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })

/** The newest, with Jairaj Ware moved to Rachael Butala and Tatanakul Mahmood left out. */
async function aNewVersion(): Promise<Buffer> {
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(readFileSync(NEWEST) as never)
  const sheet = book.worksheets[0]!
  const text = (value: unknown) =>
    typeof value === 'object' && value !== null && 'text' in value ? String((value as { text: unknown }).text) : String(value ?? '')
  let tatanakul = 0
  sheet.eachRow((row, n) => {
    const requester = text(row.getCell(5).value).trim()
    if (requester === 'jairaj_ware@example.com') row.getCell(8).value = 'rachael_butala@example.com'
    if (requester === 'tatanakul_mahmood@example.com') tatanakul = n
  })
  if (tatanakul) sheet.spliceRows(tatanakul, 1)
  return Buffer.from(await book.xlsx.writeBuffer())
}

describe('the file DIMS hands out', () => {
  it('is the matrix as it stands, in the business’s own columns', async () => {
    const template = await http
      .get('/api/imports/datasets/APPROVAL_MATRIX/template')
      .set(as(IT))
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => done(null, Buffer.concat(chunks)))
      })
      .expect(200)
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(template.body as never)
    const sheet = book.worksheets[0]!
    expect(sheet.name).toBe('Approval Matrix')
    const headers = (sheet.getRow(1).values as unknown[]).slice(1)
    expect(headers).toEqual([...APPROVAL_MATRIX_HEADERS])
    expect(sheet.rowCount - 1).toBe(61)
  })
})

describe('taking one in', () => {
  it('is IT’s alone: the desk could route its own requests with it', async () => {
    const refused = await stage(readFileSync(NEWEST), DESK).expect(403)
    expect(refused.body).toMatchObject({ code: 'IMPORT_NOT_ALLOWED' })
  })

  it('changes nothing when it is the version already applied', async () => {
    const staged = await stage(readFileSync(NEWEST)).expect(201)
    expect(staged.body).toMatchObject({ rowCount: 61, acceptedCount: 0, rejectedCount: 0, unchangedCount: 61 })
  })

  it('moves one route, retires the one it no longer carries, and the newest puts both back', async () => {
    const staged = await stage(await aNewVersion()).expect(201)
    expect(staged.body).toMatchObject({ acceptedCount: 2, rejectedCount: 0 })
    const preview = staged.body.preview as { key: string; message: string | null; changes: { field: string; to: string }[] }[]
    expect(preview.find((row) => row.key.startsWith('jairaj_ware'))?.changes).toEqual([
      { field: 'manager', from: 'feargal_butala@example.com', to: 'rachael_butala@example.com' },
    ])
    expect(preview.find((row) => row.key.startsWith('tatanakul_mahmood'))?.message).toContain('route is retired')

    await http.post(`/api/imports/${staged.body.batchId as string}/apply`).set(as(IT)).expect(201)
    const jairaj = await prisma.approvalRoute.findFirstOrThrow({
      where: { requester: { email: 'jairaj_ware@example.com' } },
      select: { manager: { select: { email: true } } },
    })
    expect(jairaj.manager?.email).toBe('rachael_butala@example.com')
    const tatanakul = await prisma.approvalRoute.findFirstOrThrow({ where: { requester: { email: 'tatanakul_mahmood@example.com' } } })
    expect(tatanakul.isActive).toBe(false)

    const back = await stage(readFileSync(NEWEST)).expect(201)
    expect(back.body).toMatchObject({ acceptedCount: 2 })
    await http.post(`/api/imports/${back.body.batchId as string}/apply`).set(as(IT)).expect(201)
    const restored = await prisma.approvalRoute.findMany({
      where: { requester: { email: { in: ['jairaj_ware@example.com', 'tatanakul_mahmood@example.com'] } } },
      select: { isActive: true, manager: { select: { email: true } } },
    })
    expect(restored.every((route) => route.isActive && route.manager?.email === 'feargal_butala@example.com')).toBe(true)
  })
})
