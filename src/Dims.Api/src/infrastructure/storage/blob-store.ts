/**
 * Where the bytes actually live.
 *
 * The storage service has always been written as though a blob driver
 * existed — "the Azure driver writes to Blob Storage", said the comment — and
 * there was no Azure driver. Every uploaded paper and every generated challan
 * was on the App Service instance's own filesystem, which App Service says
 * plainly does not persist. A restart, a scale event, a deployment slot swap:
 * the rows survive and the documents do not, and the first anybody hears of it
 * is an auditor asking for a challan from March.
 *
 * Three drivers behind one interface. The local one is development and
 * nothing else; Azure is what a deployed environment runs once it has a
 * container; Postgres is what it runs until then, because a database it
 * already has beats a filesystem that does not persist.
 *
 * ## Write-once
 *
 * A document of record is written once and never overwritten (AP-7). A
 * regenerated challan is a new path and a new version row, and a paper
 * replaced is a new upload — so an overwrite is always a bug, and both drivers
 * refuse one rather than quietly doing it. That is what makes a stored sha256
 * mean something years later.
 */

export interface StoredBlob {
  readonly blobPath: string
  readonly sha256: string
  readonly sizeBytes: number
}

export interface BlobStore {
  /** A word for the boot log and `/health`: 'local disk', 'Azure Blob', 'Postgres'. */
  readonly kind: string
  /** Where, said in one line a person can act on. */
  describe(): string
  /** Write once. Throws if the key is already taken. */
  put(key: string, bytes: Buffer): Promise<StoredBlob>
  get(key: string): Promise<Buffer>
  has(key: string): Promise<boolean>
  /**
   * Remove a blob.
   *
   * Compensation only: a paper written before a transaction that then rolled
   * back is a blob nothing will ever point at. Never a way to delete a
   * document of record.
   */
  delete(key: string): Promise<void>
  /** Whether the store can be reached at all, for `/health`. */
  reachable(): Promise<boolean>
}

/**
 * A blob name, checked before it is used.
 *
 * Paths are built from user-supplied file names and come back out of the
 * database, so neither end is trusted. Forward slashes only — `node:path.join`
 * produces backslashes on Windows and a blob name with one in it is a
 * different blob on Azure than it is on a developer's machine, which is how a
 * document uploaded locally became a 404 in UAT.
 */
export function assertUsableKey(key: string): void {
  if (!key || key.startsWith('/') || key.includes('\\')) {
    throw new Error(`Not a usable blob name: ${key}`)
  }
  if (key.split('/').some((part) => part === '' || part === '.' || part === '..')) {
    throw new Error(`Not a usable blob name: ${key}`)
  }
}

/** Always forward slashes, whatever the platform that built the path. */
export function blobKey(...parts: readonly string[]): string {
  return parts
    .join('/')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\//, '')
}
