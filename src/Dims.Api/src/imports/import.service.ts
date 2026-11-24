/**
 * Master-data import.
 *
 * The rule this is built around is AP-1: DIMS is the system of record for
 * custody, and an import may never overwrite that. A file can tell us a
 * customer's address changed; it may not tell us an instrument is in Chennai
 * when DIMS has it out on a case. Where the two disagree, the import raises an
 * exception and DIMS wins.
 *
 * The second rule is that an import is three acts, not one. Uploading reads
 * the file and judges every row -- types and formats, the closed lists, keys
 * repeated in the file or colliding with DIMS -- and produces a report and
 * nothing else. Accepting writes the rows that passed, and leaves the refused
 * ones refused (PARTIALLY_APPLIED, where there were any); they come back as a
 * workbook in the file's own columns with a Why beside each, to be corrected
 * and sent again. Discarding says no to the lot. A master-data refresh that
 * lands silently is how a wrong GST state code reaches five thousand customers.
 *
 * Datasets are registered in one table below, and there are two of them: the
 * customer master and the demo inventory list. There were four. The HSN and
 * GST sheet and the daily stock list both went on 22-Sep-2026, because v3 of
 * the register carries everything the first one did and the second was never
 * actually being sent. Adding a dataset is an entry in that table rather than
 * an importer; removing one should be the same decision made the other way.
 */

import { cleanText, splitCityLocality } from '../domain/text-clean'
import { Injectable, Logger } from '@nestjs/common'
import { createHash } from 'node:crypto'
import ExcelJS from 'exceljs'
import {
  DEMO_INVENTORY_HEADERS,
  DEMO_INVENTORY_REQUIRED,
  DEMO_INVENTORY_SHEET,
  readRow,
  rowKey,
  writeRow,
} from '../domain/demo-inventory-sheet'
import { applyRegister, registerDiff } from './asset-register.dataset'
import { MasterUnitsService } from '../admin/master-units.service'
import {
  APPROVAL_MATRIX_HEADERS,
  APPROVAL_MATRIX_REQUIRED,
  APPROVAL_MATRIX_SHEET,
  matrixRowKey,
  missingMatrixHeaders,
  readMatrixRow,
  writeMatrixRow,
  type MatrixRow,
} from '../domain/approval-matrix-sheet'
import { applyMatrixRows, currentMatrix, routeChanges } from './approval-matrix.dataset'
import { readSheetRows } from './workbook'
import { Prisma, type RoleKey } from '@prisma/client'
import { isUniqueViolation, PrismaService, type Tx } from '../infrastructure/prisma.service'
import { chunks, updateFromValues } from '../infrastructure/bulk'
import { AuditService } from '../infrastructure/audit.service'
import { DomainError, NotFoundError } from '../common/domain-error'
import type { CurrentUser } from '../common/identity'
import { abbreviationFromStateCode, isGstin, isUnregisteredMarker, stateCodeFromAbbreviation } from '../domain/tax'

export type ImportOutcome = 'NEW' | 'CHANGED' | 'UNCHANGED' | 'REJECTED'

export interface ParsedRow {
  rowNumber: number
  key: string
  values: Record<string, string>
  outcome: ImportOutcome
  message?: string
  changes?: { field: string; from: string | null; to: string | null }[]
  /** The row's cells as the file had them, for the refused-rows workbook. */
  raw?: Record<string, string>
}

/** What an apply may need beyond the rows: the one writer of products, and who is applying which file. */
export interface ApplyContext {
  readonly units: MasterUnitsService
  readonly actor: CurrentUser
  readonly fileName: string
}

interface DiffResult {
  outcome: ImportOutcome
  changes: { field: string; from: string | null; to: string | null }[]
  /**
   * Why this row was refused, when the dataset knows better than the default.
   * A missing catalogue number and an instrument that is out on a case are
   * both rejections, and telling somebody "not in DIMS" for the second one
   * sends them looking in the wrong place.
   */
  message?: string
  /**
   * What the row was matched to -- a unit's id, its product's -- kept with
   * the row so the apply writes by id rather than matching again.
   */
  resolved?: Record<string, string>
}

interface DatasetDefinition {
  label: string
  /** Columns that must be present, by their header text in the file. */
  requiredColumns: string[]
  /**
   * Every column the parser reads, in the order somebody would want to see
   * them, and what is stored under each of them today.
   *
   * This is what `GET /imports/:dataset/template` hands back: the master as it
   * stands, in the shape the parser expects, so editing it is editing a
   * spreadsheet rather than reconstructing one. It lives beside `parse`
   * deliberately — a template whose columns have drifted from the parser is a
   * file that uploads cleanly and rejects every row.
   */
  template: readonly string[]
  /**
   * What the exported worksheet is called.
   *
   * Defaults to the label. The asset register names its own, because the
   * business's file says `Demo Asset ` with a trailing space and a file that
   * comes back looking different gets queried by the person who sent it.
   */
  sheetName?: string
  current: (prisma: PrismaService) => Promise<Record<string, string>[]>
  /**
   * Turns one file row into a candidate, or rejects it by name.
   *
   * `rowNumber` is its place in the workbook, for the datasets whose rows have
   * no key of their own. The demo inventory list is one: 85 of its 189
   * catalogue numbers appear on more than one row, and two of those rows can
   * be identical — so nothing the row contains tells them apart.
   */
  parse: (
    row: Record<string, string>,
    rowNumber: number,
  ) => { key: string; values: Record<string, string> } | { reject: string }
  /** Compares a candidate against what is already stored. */
  diff: (
    prisma: PrismaService,
    candidates: { key: string; values: Record<string, string> }[],
  ) => Promise<Map<string, DiffResult>>
  /** Writes the accepted rows. Never touches custody. */
  apply: (tx: Tx, rows: ParsedRow[], context: ApplyContext) => Promise<number>
  /**
   * Which required columns a file lacks, where the dataset matches headers
   * more loosely than by exact text. The approval matrix does: its headers
   * carry ➊ and ➋ and a trailing space, and a file retyped without them is
   * still the same file.
   */
  missingColumns?: (headers: readonly string[]) => readonly string[]
  /**
   * Who may take this dataset in, where it is narrower than the import
   * screen's own roles. The approval matrix decides who approves, so it is
   * IT's to change: a desk that could upload it could route its own requests.
   */
  roles?: readonly RoleKey[]
  /**
   * What the file no longer carries, for a dataset whose file is the whole of
   * something. Each comes back as a row to apply — the approval matrix
   * retires the route — so a version that only removes a requester is still
   * a version with something to apply.
   */
  absent?: (
    prisma: PrismaService,
    keysInFile: ReadonlySet<string>,
  ) => Promise<{ key: string; values: Record<string, string>; message: string }[]>
}

const DATASETS: Record<string, DatasetDefinition> = {
  /**
   * Customer general data. The GST column holds three different kinds of
   * value and the region is the SAP two-letter state, not the GST code —
   * both handled by the domain rather than here, so the import and the seed
   * cannot drift apart.
   */
  CUSTOMER: {
    label: 'Customer master',
    requiredColumns: ['Customer Code', 'Customer Name'],
    template: [
      'Customer Code',
      'Customer Name',
      'Name (field 2)',
      'Street',
      'City',
      'Region',
      'Postal Code',
      'GST Number',
      'E-Mail Address',
    ],
    current: async (prisma) => {
      const rows = await prisma.customer.findMany({
        where: { isSapSourced: true },
        orderBy: { sapCustomerCode: 'asc' },
        select: {
          sapCustomerCode: true,
          name: true,
          addressLines: true,
          city: true,
          locality: true,
          stateCode: true,
          pincode: true,
          gstin: true,
          gstRegistrationStatus: true,
          email: true,
        },
      })
      /*
       * Written the way the parser would store it, not byte for byte.
       *
       * 271 rows of the development master still carry double spaces --
       * "DR  B LAL CLINICAL LAB" -- from before `cleanText` existed. Writing
       * them out raw meant a download-and-send-back reported them all as
       * changes, which buries the nine rows somebody actually edited. The
       * template says what the master *should* look like; repairing what is
       * stored is `scripts/repair-master-text.ts`.
       */
      return rows.map((row) => ({
        'Customer Code': row.sapCustomerCode ?? '',
        'Customer Name': cleanText(row.name),
        'Name (field 2)': '',
        Street: cleanText(row.addressLines),
        // Written back the way it is held, not the way it arrived: the import
        // split "Parel, Mumbai" into a city and a locality, and putting the
        // pair back together would hand the defect straight back.
        City: [row.locality, row.city].map((part) => cleanText(part)).filter(Boolean).join(', '),
        // The abbreviation, not the code: the parser reads this column with
        // `stateCodeFromAbbreviation`, so a number here is no state at all.
        Region: abbreviationFromStateCode(row.stateCode),
        'Postal Code': row.pincode ?? '',
        // URP is the marker the master uses and the parser reads. Writing
        // back our own word for it came back as "nothing said", which
        // turned ninety-six unregistered customers into unknown ones.
        'GST Number': row.gstin ?? (row.gstRegistrationStatus === 'UNREGISTERED' ? 'URP' : ''),
        'E-Mail Address': row.email ?? '',
      }))
    },
    parse: (row) => {
      const code = row['Customer Code']
      if (!code) return { reject: 'No customer code on this row.' }

      const rawGst = (row['GST Number'] ?? '').toUpperCase()
      const region = (row['Region'] ?? '').toUpperCase()

      let gstin = ''
      let status = 'UNKNOWN'
      let stateCode = stateCodeFromAbbreviation(region) ?? ''

      if (isGstin(rawGst)) {
        gstin = rawGst
        status = 'REGISTERED'
        stateCode = rawGst.slice(0, 2)
      } else if (isUnregisteredMarker(rawGst)) {
        status = 'UNREGISTERED'
      }

      const second = row['Name (field 2)'] ?? ''
      /*
       * The City column holds more than a city in 182 of these rows —
       * "Gandiprt,Hyderabad", "CHENNAI, TAMIL NADU". The nearness ranking
       * compares it against a unit's city, so left whole it can never match
       * Hyderabad stock for a Hyderabad customer: a silent wrong answer to the
       * one question the catalogue exists to answer.
       */
      const where = splitCityLocality(row['City'])
      return {
        key: code,
        values: {
          sapCustomerCode: code,
          name: cleanText(second ? `${row['Customer Name']} ${second}` : (row['Customer Name'] ?? '')),
          city: where.city,
          locality: where.locality ?? '',
          stateCode,
          gstin,
          gstRegistrationStatus: status,
          addressLines: cleanText(row['Street']),
          pincode: row['Postal Code'] ?? '',
          email: row['E-Mail Address'] ?? '',
        },
      }
    },
    diff: async (prisma, candidates) => {
      const existing = await prisma.customer.findMany({
        where: { sapCustomerCode: { in: candidates.map((c) => c.key) } },
      })
      const byCode = new Map(existing.map((c) => [c.sapCustomerCode!, c]))
      const result = new Map<string, DiffResult>()

      for (const candidate of candidates) {
        const current = byCode.get(candidate.key)
        if (!current) {
          result.set(candidate.key, { outcome: 'NEW', changes: [] })
          continue
        }
        const changes = Object.entries(candidate.values)
          .filter(([field]) => field !== 'sapCustomerCode')
          .map(([field, to]) => ({
            field,
            from: (current as unknown as Record<string, string | null>)[field] ?? null,
            to: to || null,
          }))
          .filter((c) => (c.from ?? '') !== (c.to ?? ''))

        result.set(candidate.key, { outcome: changes.length ? 'CHANGED' : 'UNCHANGED', changes })
      }
      return result
    },
    /**
     * Six thousand rows, in a handful of statements rather than six thousand.
     *
     * This was an `upsert` per row. Measured on a synthetic file of the real
     * size: 14.4 seconds to insert them and a blown transaction timeout to
     * update them -- "Transaction not found", half way through a master
     * refresh, some rows written and some not. The staging pass has already
     * decided which are new and which changed, so nothing here needs to ask
     * the database one row at a time.
     */
    apply: async (tx, rows) => {
      const fields = [
        'name',
        'city',
        'locality',
        'stateCode',
        'gstin',
        'gstRegistrationStatus',
        'addressLines',
        'pincode',
        'email',
      ] as const
      const value = (row: ParsedRow, field: (typeof fields)[number]) =>
        field === 'gstRegistrationStatus' ? row.values[field] || 'UNKNOWN' : row.values[field] || null

      const fresh = rows.filter((row) => row.outcome === 'NEW')
      const changed = rows.filter((row) => row.outcome !== 'NEW')

      let written = 0
      for (const slice of chunks(fresh, 1000)) {
        const made = await tx.customer.createMany({
          data: slice.map((row) => ({
            sapCustomerCode: row.key,
            isSapSourced: true,
            name: row.values.name ?? '',
            city: value(row, 'city'),
            locality: value(row, 'locality'),
            stateCode: value(row, 'stateCode'),
            gstin: value(row, 'gstin'),
            gstRegistrationStatus: value(row, 'gstRegistrationStatus') ?? 'UNKNOWN',
            addressLines: value(row, 'addressLines'),
            pincode: value(row, 'pincode'),
            email: value(row, 'email'),
          })),
          skipDuplicates: true,
        })
        written += made.count
      }

      written += await updateFromValues(tx, {
        table: 'Customer',
        keyColumn: 'sapCustomerCode',
        touch: 'updatedAt',
        columns: fields.map((name) => ({ name })),
        rows: changed.map((row) => ({ key: row.key, values: fields.map((f) => value(row, f)) })),
        /*
         * Never a row somebody typed into the app. An ad-hoc customer carries
         * `isSapSourced = false` and the master has no business overwriting
         * it, which the per-row upsert did not check either -- it matched on
         * the SAP code, which a typed row does not have, so the rule held by
         * accident. Here it is written down.
         */
        where: Prisma.sql`t."isSapSourced" = true`,
      })
      return written
    },
  },

  /**
   * The business's own list of what may go out on demo, which DIMS keeps now.
   *
   * The same file in both directions: `domain/demo-inventory-sheet.ts` holds
   * the columns once, the export writes them and the parser reads them, so
   * downloading the master and sending it back is editing a spreadsheet rather
   * than reconstructing one. The headers keep the business's spelling, trailing
   * spaces and all, and the export adds one column after them: DIMS's own
   * number for each unit, so a row without a serial finds its unit again.
   *
   * What a row does depends on what it identifies (`asset-register.dataset.ts`):
   * a DIMS number or a catalogue number and serial names one unit, which it may
   * change or add; a row with neither speaks for its catalogue number's HSN and
   * rate, the two columns every row of a catalogue number agrees about.
   */
  ASSET_REGISTER: {
    label: 'Demo inventory list',
    sheetName: DEMO_INVENTORY_SHEET,
    template: DEMO_INVENTORY_HEADERS,
    requiredColumns: [...DEMO_INVENTORY_REQUIRED],
    current: async (prisma) => {
      const units = await prisma.demoAsset.findMany({
        where: { isActive: true },
        orderBy: [{ inventoryNumber: 'asc' }, { serialNumber: 'asc' }, { unitNumber: 'asc' }],
        select: {
          unitNumber: true,
          description1: true,
          serialNumber: true,
          category: true,
          division: true,
          netBookValue: true,
          // What this unit moves at. The column is older than the name the
          // business uses for it: the register calls it Value for Movement.
          valueForMovement: true,
          product: { select: { catalogueNumber: true, hsnCode: true, gstRate: true } },
        },
      })
      return units.map((unit) =>
        writeRow({
          unitNumber: unit.unitNumber,
          catalogueNumber: unit.product.catalogueNumber,
          description: unit.description1,
          serialNumber: unit.serialNumber,
          category: unit.category,
          division: unit.division,
          hsnCode: unit.product.hsnCode,
          gstRate: unit.product.gstRate?.toString() ?? null,
          netBookValue: unit.netBookValue?.toString() ?? null,
          movementValue: unit.valueForMovement?.toString() ?? null,
        }),
      )
    },
    parse: (row, rowNumber) => {
      const read = readRow(row)
      if ('reject' in read) return read
      /*
       * Every row needs a handle of its own, because the importer refuses a
       * file that uses one twice -- rightly: that is a file saying two things
       * about one unit. A DIMS number is one; so is a catalogue number with its
       * serial. A catalogue number alone is not: 85 of v3's 189 appear on more
       * than one row, and two of those rows can be identical, so position is
       * the only thing left that tells them apart.
       */
      return {
        key: rowKey(read, rowNumber),
        values: {
          unitNumber: read.unitNumber ? String(read.unitNumber) : '',
          catalogueNumber: read.catalogueNumber,
          serialNumber: read.serialNumber,
          description: read.description,
          hsnCode: read.hsnCode,
          gstRate: read.gstRate,
          category: read.category,
          division: read.division,
          netBookValue: read.netBookValue,
          movementValue: read.movementValue,
        },
      }
    },
    diff: registerDiff,
    apply: (tx, rows, context) => applyRegister(rows, { tx, ...context }),
  },
}

/** A matrix row as the importer's string bag, and back. */
function matrixValues(row: MatrixRow): Record<string, string> {
  return {
    serial: row.serial === null ? '' : String(row.serial),
    division: row.division,
    team: row.team,
    region: row.region,
    requester: row.requester,
    reviewer: row.reviewer ?? '',
    desk: row.desk ?? '',
    manager: row.manager,
    extension: row.extension ?? '',
  }
}

function matrixRowOf(values: Record<string, string>): MatrixRow {
  const serial = Number(values.serial)
  return {
    serial: Number.isInteger(serial) && serial > 0 ? serial : null,
    division: values.division === 'CDG' ? 'CDG' : 'LSG',
    team: values.team ?? '',
    region: values.region ?? '',
    requester: values.requester ?? '',
    reviewer: values.reviewer || null,
    desk: values.desk || null,
    manager: values.manager ?? '',
    extension: values.extension || null,
  }
}

/**
 * The business's approval matrix: who reviews, who runs the desk, who approves
 * and who decides an extension, per requester.
 *
 * The same file in and out: the template is the matrix as it stands, in the
 * business's own columns. Applying it provisions everybody it names — a name
 * guessed from the address for somebody DIMS has not met — with the roles
 * their columns give, and writes a route per row. A route the file no longer
 * carries is retired rather than deleted. Nobody's access is taken away here;
 * that is User Management's, where somebody can see who they are first.
 */
DATASETS.APPROVAL_MATRIX = {
  label: 'Approval matrix',
  roles: ['SYS_ADMIN'],
  sheetName: APPROVAL_MATRIX_SHEET,
  template: APPROVAL_MATRIX_HEADERS,
  requiredColumns: [...APPROVAL_MATRIX_REQUIRED],
  missingColumns: missingMatrixHeaders,
  current: async (prisma) => (await currentMatrix(prisma)).map((row) => writeMatrixRow(row)),
  parse: (row) => {
    const read = readMatrixRow(row)
    if ('reject' in read) return read
    return { key: matrixRowKey(read), values: matrixValues(read) }
  },
  diff: async (prisma, candidates) => {
    const live = new Map((await currentMatrix(prisma)).map((row) => [row.key, row]))
    const results = new Map<string, DiffResult>()
    for (const candidate of candidates) {
      const before = live.get(candidate.key)
      const changes = routeChanges(before, matrixRowOf(candidate.values))
      results.set(candidate.key, {
        outcome: before ? (changes.length ? 'CHANGED' : 'UNCHANGED') : 'NEW',
        changes,
      })
    }
    return results
  },
  absent: async (prisma, keysInFile) =>
    (await currentMatrix(prisma))
      .filter((row) => !keysInFile.has(row.key))
      .map((row) => ({
        key: row.key,
        values: { ...matrixValues(row), retire: 'yes' },
        message: `${row.requester} (${row.region}) is not in this file, so their route is retired.`,
      })),
  apply: async (tx, rows) => {
    const writing = rows.filter((row) => row.values.retire !== 'yes').map((row) => matrixRowOf(row.values))
    const retiring = rows.filter((row) => row.values.retire === 'yes').map((row) => row.key)
    const done = await applyMatrixRows(tx, writing, retiring)
    return done.routes + done.retired
  },
}

function mayImport(dataset: DatasetDefinition, actor: CurrentUser): void {
  if (!dataset.roles || dataset.roles.some((role) => actor.roles.includes(role))) return
  throw new DomainError('IMPORT_NOT_ALLOWED', `Only IT can take in the ${dataset.label.toLowerCase()}.`)
}

export const IMPORT_DATASETS = Object.entries(DATASETS).map(([code, d]) => ({
  code,
  label: d.label,
  requiredColumns: d.requiredColumns,
  /** Every column the file may carry, in order, so the upload can list them all and mark the required. */
  columns: d.template,
}))

@Injectable()
export class ImportService {
  private readonly logger = new Logger(ImportService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly units: MasterUnitsService,
  ) {}

  /**
   * Reads the file and works out what it would change. Writes nothing to the
   * data it describes — only the batch, its rows and its exceptions, so that
   * what was proposed stays on the record whether or not it was applied.
   */
  async stage(
    sourceType: string,
    file: { originalname: string; buffer: Buffer },
    actor: CurrentUser,
  ) {
    const dataset = DATASETS[sourceType]
    if (!dataset) throw new NotFoundError(`The dataset ${sourceType}`)
    mayImport(dataset, actor)

    const rows = await this.readSheet(file.buffer)
    if (!rows.length) throw new DomainError('EMPTY_FILE', 'That file has no rows in it.')

    const header = Object.keys(rows[0]!)
    const missing = dataset.missingColumns
      ? dataset.missingColumns(header)
      : dataset.requiredColumns.filter((c) => !header.includes(c))
    if (missing.length) {
      throw new DomainError(
        'COLUMNS_MISSING',
        `This file is missing ${missing.join(' and ')}. Expected ${dataset.requiredColumns.join(', ')}.`,
        { missing, found: header },
      )
    }

    const parsed: ParsedRow[] = []
    const candidates: { key: string; values: Record<string, string> }[] = []
    const seen = new Set<string>()

    rows.forEach((raw, index) => {
      const rowNumber = index + 2 // 1-based, and the header is row 1.
      const outcome = dataset.parse(raw, rowNumber)
      if ('reject' in outcome) {
        parsed.push({ rowNumber, key: '', values: raw, raw, outcome: 'REJECTED', message: outcome.reject })
        return
      }
      if (seen.has(outcome.key)) {
        parsed.push({
          rowNumber,
          key: outcome.key,
          values: outcome.values,
          raw,
          outcome: 'REJECTED',
          message: `${outcome.key} appears more than once in this file.`,
        })
        return
      }
      seen.add(outcome.key)
      candidates.push(outcome)
      parsed.push({ rowNumber, key: outcome.key, values: outcome.values, raw, outcome: 'UNCHANGED' })
    })

    const diffs = await dataset.diff(this.prisma, candidates)
    if (dataset.absent) {
      for (const gone of await dataset.absent(this.prisma, seen)) {
        parsed.push({ rowNumber: 0, key: gone.key, values: gone.values, outcome: 'CHANGED', message: gone.message })
      }
    }
    for (const row of parsed) {
      if (row.outcome === 'REJECTED' || row.rowNumber === 0) continue
      const diff = diffs.get(row.key)
      if (!diff) continue
      row.outcome = diff.outcome
      row.changes = diff.changes
      if (diff.resolved) row.values = { ...row.values, ...diff.resolved }
      if (diff.message && diff.outcome !== 'REJECTED') row.message = diff.message
      if (diff.outcome === 'REJECTED') {
        row.message =
          diff.message ??
          `${row.key} is not in DIMS. The asset register decides what exists, so this row cannot create it.`
      }
    }

    const hash = createHash('sha256').update(file.buffer).digest('hex')
    const counts = {
      rowCount: parsed.length,
      acceptedCount: parsed.filter((r) => r.outcome === 'NEW' || r.outcome === 'CHANGED').length,
      newCount: parsed.filter((r) => r.outcome === 'NEW').length,
      rejectedCount: parsed.filter((r) => r.outcome === 'REJECTED').length,
      unchangedCount: parsed.filter((r) => r.outcome === 'UNCHANGED').length,
    }

    const batch = await this.prisma.runInTransaction(async (tx) => {
      const created = await tx.importBatch.create({
        data: {
          sourceType,
          sourceChannel: 'UPLOAD',
          sourceFileName: file.originalname,
          sourceFileHash: hash,
          uploadedByUserId: actor.id,
          status: 'STAGED',
          rowCount: counts.rowCount,
          acceptedCount: counts.acceptedCount,
          rejectedCount: counts.rejectedCount,
          unchangedCount: counts.unchangedCount,
        },
      })

      for (let i = 0; i < parsed.length; i += 1000) {
        await tx.importRow.createMany({
          data: parsed.slice(i, i + 1000).map((r) => ({
            importBatchId: created.id,
            rowNumber: r.rowNumber,
            rawValues: {
              ...r.values,
              __key: r.key,
              ...(r.changes ? { __changes: r.changes } : {}),
              // The cells as the file had them: the refused-rows workbook gives them back unchanged.
              ...(r.raw ? { __raw: r.raw } : {}),
            } as never,
            outcome: r.outcome,
            message: r.message ?? null,
          })),
        })
      }

      const exceptions = parsed.filter((r) => r.outcome === 'REJECTED')
      for (let i = 0; i < exceptions.length; i += 1000) {
        await tx.importException.createMany({
          data: exceptions.slice(i, i + 1000).map((r) => ({
            importBatchId: created.id,
            rowNumber: r.rowNumber,
            exceptionType: 'ROW_REFUSED',
            severity: 'ERROR',
            message: r.message ?? 'Refused.',
          })),
        })
      }

      await this.audit.record(tx, {
        entityType: 'ImportBatch',
        entityId: created.id,
        action: 'IMPORT_STAGED',
        actor,
        detail: { sourceType, fileName: file.originalname, sha256: hash, ...counts },
      })

      return created
    })

    this.logger.log(
      `${sourceType} staged from ${file.originalname}: ${counts.acceptedCount} to apply, ${counts.rejectedCount} refused`,
    )

    return {
      batchId: batch.id,
      sourceType,
      label: dataset.label,
      fileName: file.originalname,
      ...counts,
      // Enough to decide with, not the whole file.
      preview: parsed
        .filter((r) => r.outcome !== 'UNCHANGED')
        .slice(0, 100)
        .map((r) => ({
          rowNumber: r.rowNumber,
          key: r.key,
          outcome: r.outcome,
          message: r.message ?? null,
          changes: r.changes ?? [],
        })),
    }
  }

  /**
   * Accepts a staged batch: writes the rows that passed and leaves the refused
   * ones refused. Separate from staging on purpose: somebody has to have
   * looked at the report.
   */
  async apply(batchId: string, actor: CurrentUser) {
    const batch = await this.prisma.importBatch.findUnique({ where: { id: batchId } })
    if (!batch) throw new NotFoundError('That import')
    if (batch.status === 'APPLIED' || batch.status === 'PARTIALLY_APPLIED') {
      throw new DomainError('ALREADY_APPLIED', 'This import has already been applied.')
    }
    if (batch.status === 'REJECTED') {
      throw new DomainError('IMPORT_NOT_STAGED', 'This import was discarded. Upload the file again to take it in.')
    }
    const dataset = DATASETS[batch.sourceType]
    if (!dataset) throw new NotFoundError(`The dataset ${batch.sourceType}`)
    mayImport(dataset, actor)

    const rows = await this.prisma.importRow.findMany({
      where: { importBatchId: batchId, outcome: { in: ['NEW', 'CHANGED'] } },
      orderBy: { rowNumber: 'asc' },
    })

    if (!rows.length) {
      throw new DomainError('NOTHING_TO_APPLY', 'Nothing in this file changes anything, so there is nothing to apply.')
    }

    /**
     * The key is read back from the row, not re-derived from it.
     *
     * It used to be reconstructed as `sapCustomerCode ?? catalogueNumber`,
     * which meant adding a dataset silently broke applying it: the key came
     * back empty, every lookup missed, and the batch was marked applied having
     * written nothing. Staging records the key it decided on, and a row without
     * one stops the whole apply rather than skipping quietly.
     */
    const parsed: ParsedRow[] = rows.map((r) => {
      const raw = r.rawValues as Record<string, unknown>
      const { __changes, __key, __raw, ...values } = raw
      void __changes
      void __raw
      const fields = values as Record<string, string>
      // `__key` is absent on rows staged before it was recorded; those two
      // datasets keyed on a field that is still in the row.
      const key = String(__key ?? fields.sapCustomerCode ?? fields.catalogueNumber ?? '')
      if (!key) {
        throw new DomainError(
          'ROW_KEY_MISSING',
          `Row ${r.rowNumber} of this import has no key recorded, so it cannot be matched to anything. Upload the file again.`,
          { rowNumber: r.rowNumber },
        )
      }
      return { rowNumber: r.rowNumber, key, values: fields, outcome: r.outcome as ImportOutcome }
    })

    // Some rows refused: the rest go in, and the batch says it was only part of the file.
    const status = batch.rejectedCount > 0 ? ('PARTIALLY_APPLIED' as const) : ('APPLIED' as const)
    let written: number
    try {
      written = await this.prisma.runInTransaction(
        async (tx) => {
          const count = await dataset.apply(tx, parsed, { units: this.units, actor, fileName: batch.sourceFileName })
          await tx.importBatch.update({ where: { id: batchId }, data: { status, appliedAt: new Date() } })
          await this.audit.record(tx, {
            entityType: 'ImportBatch',
            entityId: batchId,
            action: 'IMPORT_APPLIED',
            actor,
            detail: {
              sourceType: batch.sourceType,
              fileName: batch.sourceFileName,
              rowsWritten: count,
              refused: batch.rejectedCount,
            },
          })
          return count
        },
        { timeoutMs: 60_000 },
      )
    } catch (error) {
      /*
       * The unit key, hit by something that changed after the file was read:
       * a serial typed on Master data in between. Nothing was written -- the
       * transaction is whole or nothing -- and reading the file again says
       * which row it is.
       */
      if (isUniqueViolation(error) && /UX_DemoAsset_ProductSerial/.test(String((error as Error).message))) {
        throw new DomainError(
          'DUPLICATE_SERIAL',
          'A serial in this file was given to another unit of its catalogue number after the file was read. Nothing was applied: upload it again to see which row.',
        )
      }
      throw error
    }

    return { batchId, sourceType: batch.sourceType, rowsWritten: written, status, refused: batch.rejectedCount }
  }

  /** Saying no to a staged batch: nothing it proposed is written, and it stays on the record as refused. */
  async discard(batchId: string, actor: CurrentUser) {
    const batch = await this.prisma.importBatch.findUnique({ where: { id: batchId } })
    if (!batch) throw new NotFoundError('That import')
    const dataset = DATASETS[batch.sourceType]
    if (dataset) mayImport(dataset, actor)
    if (batch.status !== 'STAGED') {
      throw new DomainError(
        'IMPORT_NOT_STAGED',
        batch.status === 'REJECTED' ? 'This import was already discarded.' : 'This import was applied, so it can no longer be discarded.',
      )
    }
    await this.prisma.runInTransaction(async (tx) => {
      await tx.importBatch.update({ where: { id: batchId }, data: { status: 'REJECTED' } })
      await this.audit.record(tx, {
        entityType: 'ImportBatch',
        entityId: batchId,
        action: 'IMPORT_DISCARDED',
        actor,
        detail: { sourceType: batch.sourceType, fileName: batch.sourceFileName },
      })
    })
    return { batchId, status: 'REJECTED' as const }
  }

  /**
   * The refused rows, as a workbook in the file's own columns with a Why at
   * the end of each: corrected and sent again, it is an ordinary upload. The
   * cells are the ones the file had, not DIMS's reading of them, so a person
   * fixing a row is looking at what they typed.
   */
  async rejected(batchId: string): Promise<{ fileName: string; bytes: Buffer }> {
    const batch = await this.prisma.importBatch.findUnique({ where: { id: batchId } })
    if (!batch) throw new NotFoundError('That import')
    const dataset = DATASETS[batch.sourceType]
    if (!dataset) throw new NotFoundError(`The dataset ${batch.sourceType}`)

    const rows = await this.prisma.importRow.findMany({
      where: { importBatchId: batchId, outcome: 'REJECTED' },
      orderBy: { rowNumber: 'asc' },
    })
    const book = new ExcelJS.Workbook()
    const sheet = book.addWorksheet((dataset.sheetName ?? dataset.label).slice(0, 31))
    sheet.addRow([...dataset.template, 'Why'])
    sheet.getRow(1).font = { bold: true }
    for (const row of rows) {
      const stored = row.rawValues as Record<string, unknown>
      const cells = (stored.__raw as Record<string, string> | undefined) ?? (stored as Record<string, string>)
      const why = `Row ${row.rowNumber}: ${row.message ?? 'Refused.'}`
      sheet.addRow([...dataset.template.map((column) => String(cells[column] ?? '')), why])
    }
    sheet.columns = [...dataset.template, 'Why'].map((column) => ({
      width: column === 'Why' ? 80 : Math.min(40, Math.max(14, column.length + 4)),
    }))

    const stem = batch.sourceFileName.replace(/\.xlsx?$/i, '')
    return { fileName: `${stem} - refused rows.xlsx`, bytes: Buffer.from(await book.xlsx.writeBuffer()) }
  }

  /**
   * The master as it stands, in the shape the parser expects.
   *
   * "Allow downloading the template in its current state — easier to edit."
   * A blank sheet of column names means retyping five thousand customers to
   * change nine of them; this is the file people actually want, and because
   * the columns come from the dataset definition beside `parse`, a template
   * that uploads cleanly and rejects every row is not a thing that can happen.
   *
   * xlsx rather than CSV, because `readSheet` reads a workbook — a template
   * the import could not read back would be worse than none.
   */
  async template(sourceType: string): Promise<{ fileName: string; bytes: Buffer }> {
    const dataset = DATASETS[sourceType]
    if (!dataset) throw new NotFoundError(`The dataset ${sourceType}`)

    const rows = await dataset.current(this.prisma)
    const book = new ExcelJS.Workbook()
    const sheet = book.addWorksheet((dataset.sheetName ?? dataset.label).slice(0, 31))
    sheet.addRow([...dataset.template])
    sheet.getRow(1).font = { bold: true }
    for (const row of rows) sheet.addRow(dataset.template.map((column) => row[column] ?? ''))
    sheet.columns = dataset.template.map((column) => ({ width: Math.min(40, Math.max(14, column.length + 4)) }))

    const stamp = new Date().toISOString().slice(0, 10)
    this.logger.log(`${sourceType} template drawn with ${rows.length} row(s)`)
    return {
      fileName: `${sourceType.toLowerCase()}-${stamp}.xlsx`,
      bytes: Buffer.from(await book.xlsx.writeBuffer()),
    }
  }

  async history(take = 25) {
    const batches = await this.prisma.importBatch.findMany({
      orderBy: { receivedAt: 'desc' },
      take,
      include: { _count: { select: { exceptions: true } } },
    })
    const people = await this.prisma.appUser.findMany({ select: { id: true, displayName: true } })

    return batches.map((b) => ({
      id: b.id,
      sourceType: b.sourceType,
      label: DATASETS[b.sourceType]?.label ?? b.sourceType,
      fileName: b.sourceFileName,
      receivedAt: b.receivedAt,
      appliedAt: b.appliedAt,
      status: b.status,
      uploadedBy: people.find((p) => p.id === b.uploadedByUserId)?.displayName ?? 'Unknown',
      rowCount: b.rowCount,
      acceptedCount: b.acceptedCount,
      rejectedCount: b.rejectedCount,
      unchangedCount: b.unchangedCount,
      exceptionCount: b._count.exceptions,
    }))
  }

  async exceptions(batchId: string) {
    return this.prisma.importException.findMany({
      where: { importBatchId: batchId },
      orderBy: { rowNumber: 'asc' },
      take: 500,
    })
  }

  /**
   * Reads the first worksheet into plain objects keyed by header text — the
   * same reader the seed uses, so a file that imports cleanly seeds the same.
   */
  private async readSheet(buffer: Buffer): Promise<Record<string, string>[]> {
    let sheet: Awaited<ReturnType<typeof readSheetRows>>
    try {
      sheet = await readSheetRows(buffer)
    } catch {
      throw new DomainError('UNREADABLE', 'That file could not be read as a spreadsheet.')
    }
    if (!sheet) throw new DomainError('EMPTY_FILE', 'That workbook has no sheets in it.')
    return [...sheet.rows]
  }
}
