/**
 * Writing a lot of rows without a round trip for each one.
 *
 * Applying the customer master ran 5,700 sequential `upsert` calls inside one
 * transaction. Measured against a synthetic file of that size: 14.4 seconds to
 * insert them, and the update pass — the commoner one, since the master
 * arrives again every few weeks — never finished at all. It hit the fifteen
 * second transaction timeout and came back with "Transaction not found", half
 * way through a master-data refresh, having written some rows and not others.
 *
 * The shape of the fix is the shape the seed already used: one `INSERT` per
 * thousand new rows, and one `UPDATE … FROM (VALUES …)` per five hundred
 * changed ones. The seed builds that SQL by pasting escaped strings together,
 * which is defensible there — it reads a file this repository owns — and is
 * not defensible here, where the values come out of a workbook somebody
 * uploaded. So everything below is a bound parameter, and the only things
 * interpolated are table and column names, checked against a pattern first.
 *
 * Types are named per column because a `VALUES` list of bare parameters has
 * no type Postgres can infer. Every value goes in as text and is cast back on
 * the way out, which is also what makes a numeric column safe to write from a
 * spreadsheet cell.
 */

import { Prisma } from '@prisma/client'

/** The subset of the client both a transaction and the client itself satisfy. */
export interface RawRunner {
  $executeRaw(query: Prisma.Sql): Promise<number>
}

export interface BulkColumn {
  /** The column being written. */
  readonly name: string
  /**
   * The Postgres type to read the supplied text back as. Text by default;
   * name the type for anything else, or the assignment fails at the database.
   */
  readonly as?: string
  /**
   * A null leaves what is stored alone, rather than clearing it. A blank cell
   * in a master file says nothing -- the whole reason a master is worth
   * downloading is the gaps in it -- and writing it as NULL is how a row that
   * gave an HSN and no rate would have wiped the rate.
   */
  readonly keep?: boolean
}

export interface BulkRow {
  readonly key: string
  /** One value per column, in the same order, null where the row has none. */
  readonly values: readonly (string | null)[]
}

/**
 * A name this module is willing to paste into SQL.
 *
 * Table and column names cannot be parameters, so they are the one thing here
 * that is interpolated. They come from this codebase rather than from a file,
 * and the check makes that a fact rather than a convention.
 */
function ident(name: string): Prisma.Sql {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`Not usable as a SQL identifier: ${name}`)
  return Prisma.raw(`"${name}"`)
}

/**
 * A type this module is willing to cast to: a built-in (`numeric`, `date`) or
 * one of the schema's own enums, quoted as Postgres needs it (`"AssetCategory"`).
 *
 * The enum form was refused, so applying any changed demo-inventory row threw
 * inside the transaction and rolled the whole import back — every stage that
 * previewed "3 will change" ended in an error nobody saw coming.
 */
export function castTo(type: string | undefined): Prisma.Sql {
  if (type === undefined) return Prisma.empty
  const builtIn = /^[a-z][a-z0-9 ]{0,30}$/.test(type)
  const quotedEnum = /^"[A-Z][A-Za-z0-9]{0,40}"$/.test(type)
  if (!builtIn && !quotedEnum) throw new Error(`Not usable as a SQL type: ${type}`)
  return Prisma.raw(`::${type}`)
}

export function chunks<T>(rows: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let at = 0; at < rows.length; at += size) out.push(rows.slice(at, at + size))
  return out
}

/**
 * One `UPDATE` per chunk, matching each row by its key.
 *
 * Returns how many rows the database says it changed, which is not always the
 * number supplied: a key the table does not hold matches nothing, and that is
 * the honest count to report.
 */
export async function updateFromValues(
  tx: RawRunner,
  spec: {
    readonly table: string
    readonly keyColumn: string
    readonly columns: readonly BulkColumn[]
    readonly rows: readonly BulkRow[]
    /** A further condition on the row being updated, written against `t`. */
    readonly where?: Prisma.Sql | undefined
    /** A timestamp column to set to now() — Prisma's `@updatedAt` is client-side. */
    readonly touch?: string | undefined
    readonly chunk?: number | undefined
  },
): Promise<number> {
  if (!spec.rows.length) return 0
  const width = spec.columns.length
  for (const row of spec.rows) {
    if (row.values.length !== width) {
      throw new Error(`Row ${row.key} has ${row.values.length} values for ${width} columns`)
    }
  }

  const table = ident(spec.table)
  const key = ident(spec.keyColumn)
  const alias = spec.columns.map((_, at) => ident(`c${at}`))
  const sets = Prisma.join(
    spec.columns.map((column, at) =>
      column.keep
        ? Prisma.sql`${ident(column.name)} = COALESCE(v.${alias[at]}${castTo(column.as)}, t.${ident(column.name)})`
        : Prisma.sql`${ident(column.name)} = v.${alias[at]}${castTo(column.as)}`,
    ),
    ', ',
  )
  const touched = spec.touch ? Prisma.sql`, ${ident(spec.touch)} = now()` : Prisma.empty
  const names = Prisma.join([ident('k'), ...alias], ', ')
  const also = spec.where ? Prisma.sql` AND ${spec.where}` : Prisma.empty

  let changed = 0
  for (const slice of chunks(spec.rows, spec.chunk ?? 500)) {
    const tuples = Prisma.join(
      slice.map((row) => Prisma.sql`(${row.key}::text, ${Prisma.join(row.values.map((one) => Prisma.sql`${one}::text`))})`),
      ', ',
    )
    changed += await tx.$executeRaw(Prisma.sql`
      UPDATE ${table} AS t
      SET ${sets}${touched}
      FROM (VALUES ${tuples}) AS v(${names})
      WHERE t.${key} = v.k${also}
    `)
  }
  return changed
}
