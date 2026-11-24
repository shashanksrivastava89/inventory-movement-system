/**
 * The development driver: bytes on the disk beside the process.
 *
 * Right for a developer's machine and wrong everywhere else — App Service's
 * filesystem does not persist, so this in a deployed environment is a
 * countdown to a missing challan. `StorageService` says so at boot, loudly,
 * when it finds itself here in production.
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize, resolve, sep } from 'node:path'
import { assertUsableKey, type BlobStore, type StoredBlob } from './blob-store'

export class LocalBlobStore implements BlobStore {
  readonly kind = 'local disk'

  constructor(private readonly root: string) {}

  static rootFrom(configured: string | undefined, appRoot: string): string {
    const said = configured ?? './.storage'
    return isAbsolute(said) ? said : resolve(appRoot, said)
  }

  describe(): string {
    return this.root
  }

  async put(key: string, bytes: Buffer): Promise<StoredBlob> {
    assertUsableKey(key)
    const target = this.safeResolve(key)
    await mkdir(dirname(target), { recursive: true })
    /*
     * `wx` — create, and fail if it is already there.
     *
     * A document of record is written once. An overwrite is always a bug, and
     * one that silently succeeds replaces bytes whose sha256 is recorded in a
     * row somebody will one day check.
     */
    await writeFile(target, bytes, { flag: 'wx' })
    return {
      blobPath: key,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      sizeBytes: bytes.byteLength,
    }
  }

  async get(key: string): Promise<Buffer> {
    assertUsableKey(key)
    return readFile(this.safeResolve(key))
  }

  async has(key: string): Promise<boolean> {
    try {
      assertUsableKey(key)
      await stat(this.safeResolve(key))
      return true
    } catch {
      return false
    }
  }

  async delete(key: string): Promise<void> {
    assertUsableKey(key)
    await rm(this.safeResolve(key), { force: true })
  }

  async reachable(): Promise<boolean> {
    try {
      await mkdir(this.root, { recursive: true })
      return true
    } catch {
      return false
    }
  }

  /**
   * A stored path came out of the database, but it was built from a
   * user-supplied file name. Nothing may escape the storage root.
   */
  private safeResolve(key: string): string {
    const target = resolve(join(this.root, normalize(key)))
    if (target !== this.root && !target.startsWith(this.root + sep)) {
      throw new Error(`Refusing to access a path outside the storage root: ${key}`)
    }
    return target
  }
}
