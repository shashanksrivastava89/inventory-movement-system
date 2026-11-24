/**
 * The driver for a deployment that has a database and nowhere else to put
 * things.
 *
 * DIMS has a Postgres Flexible Server, provisioned and backed up. It does not
 * have a storage account, and getting one is an approval away. Meanwhile every
 * challan, GRN and field service report was being written to the App Service
 * instance's own filesystem, which App Service says plainly does not persist:
 * a restart, a deploy or a scale event, and the rows survive while the
 * documents do not. Against a six-to-seven year GST retention that is not a
 * degradation, it is the loss of a statutory record.
 *
 * So: the bytes go in the database we already have. Durable, transactional,
 * inside the same backup and the same point-in-time restore as the rows that
 * point at them, and needing nobody's permission.
 *
 * ## What this is not
 *
 * It is not where a large corpus belongs. A few hundred megabytes is
 * comfortable — Postgres TOASTs a `bytea` out of line and never reads it
 * unless asked — and a few gigabytes is the point to stop. Every byte also
 * travels through this process rather than straight out of a container, which
 * is why the bundle and export paths keep their concurrency limit and their
 * refusal above two thousand papers.
 *
 * Switching to Azure Blob later is two app settings and a restart. That is the
 * whole reason the driver seam exists.
 */

import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { assertUsableKey, type BlobStore, type StoredBlob } from './blob-store'

/**
 * The slice of Prisma this driver needs.
 *
 * Narrow on purpose: the store is given a way to reach the table and nothing
 * else, so it cannot grow a second job. Taken off the generated client rather
 * than hand-written, so a schema change that breaks it stops compiling here
 * instead of failing at the first upload in UAT.
 */
export type BlobRows = Pick<PrismaClient, 'documentBlob' | '$queryRaw'>

/** Prisma's code for "a unique constraint would have been broken". */
const ALREADY_THERE = 'P2002'

/**
 * A Node `Buffer` as the plain `Uint8Array` Prisma's `Bytes` column takes.
 *
 * A view over the same memory, not a copy: a challan is a few hundred
 * kilobytes and an export moves hundreds of them, so copying every one to
 * satisfy a type would be a real cost for no gain. The two differ only in
 * whether the backing store could be shared, and a Buffer's never is.
 */
function asBytes(buffer: Buffer): Uint8Array<ArrayBuffer> {
  return new Uint8Array(buffer.buffer as ArrayBuffer, buffer.byteOffset, buffer.byteLength)
}

export class PostgresBlobStore implements BlobStore {
  readonly kind = 'Postgres'

  constructor(private readonly rows: BlobRows) {}

  describe(): string {
    return 'the DIMS database, table DocumentBlob'
  }

  async put(key: string, bytes: Buffer): Promise<StoredBlob> {
    assertUsableKey(key)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    /*
     * A document of record is written once (AP-7), and here the primary key is
     * what enforces it: a second write to the same key breaks the constraint
     * and the database refuses, exactly as the local driver's `wx` flag and
     * Azure's `ifNoneMatch: '*'` do. An overwrite that succeeded quietly would
     * make the sha256 recorded beside it a lie.
     */
    try {
      await this.rows.documentBlob.create({ data: { key, bytes: asBytes(bytes), sha256, byteLength: bytes.byteLength } })
    } catch (error) {
      if ((error as { code?: string }).code === ALREADY_THERE) {
        throw new Error(`A document is already stored at ${key}, and documents of record are written once.`)
      }
      throw error
    }
    return { blobPath: key, sha256, sizeBytes: bytes.byteLength }
  }

  async get(key: string): Promise<Buffer> {
    assertUsableKey(key)
    const row = await this.rows.documentBlob.findUnique({ where: { key }, select: { bytes: true } })
    if (!row) throw new Error(`No document is stored at ${key}.`)
    return Buffer.from(row.bytes)
  }

  /**
   * Whether the bytes are there, without reading them.
   *
   * `select: { key: true }` matters: a `has` that pulled the blob would make
   * checking a hundred papers before an export as expensive as sending them.
   */
  async has(key: string): Promise<boolean> {
    try {
      assertUsableKey(key)
      return (await this.rows.documentBlob.findUnique({ where: { key }, select: { key: true } })) !== null
    } catch {
      return false
    }
  }

  async delete(key: string): Promise<void> {
    assertUsableKey(key)
    await this.rows.documentBlob.deleteMany({ where: { key } })
  }

  async reachable(): Promise<boolean> {
    try {
      await this.rows.$queryRaw`SELECT 1`
      return true
    } catch {
      return false
    }
  }
}
