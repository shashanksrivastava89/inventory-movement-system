/**
 * Blob storage for attachments and generated documents.
 *
 * Behind an interface, per the blueprint's rule that every Phase 1 shortcut
 * sits behind one so the Phase 2 upgrade is an adapter swap. This file has
 * always said that. What it did not have, until now, was the Azure driver —
 * so every uploaded paper and every generated challan lived on the App
 * Service instance's own filesystem, which App Service says plainly does not
 * persist. A restart, a scale event, a slot swap: the rows survive and the
 * documents do not, and the first anybody hears of it is an auditor asking
 * for a challan from March.
 *
 * Which driver is a deployment setting, never a code path chosen by a
 * request: Azure whenever this environment has been given a container, the
 * database whenever it is deployed and has not, local disk on a developer's
 * machine, and `BLOB_DRIVER` to force any of the three. It is announced at
 * boot and on `/health`, because "which store is this reading from" is the
 * first question when a document will not open.
 *
 * The Postgres driver exists because DIMS was given a database and no storage
 * account: the bytes go where the rows that point at them already go, inside
 * the same backup and the same point-in-time restore. Moving to Azure Blob
 * later is two app settings and a restart, which is what the seam is for.
 *
 * Generated documents are immutable (AP-7): a key is written once and never
 * overwritten. A regenerated challan gets a new key and a new version row.
 */

import { existsSync } from 'node:fs'
import { dirname, join, parse, resolve } from 'node:path'
import { Injectable, Logger } from '@nestjs/common'
import { AzureBlobStore } from './storage/azure-blob-store'
import { blobKey, type BlobStore, type StoredBlob } from './storage/blob-store'
import { LocalBlobStore } from './storage/local-blob-store'
import { PostgresBlobStore } from './storage/postgres-blob-store'
import { PrismaService } from './prisma.service'

export type { StoredBlob }

/**
 * The directory holding this package's package.json.
 *
 * Walks up from the compiled file rather than counting, because the number to
 * count is a property of the build layout and there are three of them.
 */
function packageRoot(): string {
  let here = __dirname
  while (!existsSync(join(here, 'package.json'))) {
    const up = dirname(here)
    if (up === here || up === parse(here).root) return resolve(join(__dirname, '..', '..'))
    here = up
  }
  return here
}

/**
 * Which driver a given environment asks for. Exported so a test can assert it.
 *
 * Azure whenever this environment has been given a container. Otherwise the
 * database, which every deployed environment has — DIMS was given a Postgres
 * Flexible Server and no storage account, and the instance filesystem is not a
 * place a document of record can live. Local disk is a developer's machine and
 * the test suite, where `BLOB_ROOT` is paired with a disposable database.
 */
export function driverFor(env: NodeJS.ProcessEnv): 'azure' | 'local' | 'postgres' {
  const forced = env['BLOB_DRIVER']
  if (forced === 'azure' || forced === 'local' || forced === 'postgres') return forced
  if (AzureBlobStore.configured(env)) return 'azure'
  return env['NODE_ENV'] === 'production' ? 'postgres' : 'local'
}

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name)
  private readonly store: BlobStore

  constructor(private readonly prisma: PrismaService) {
    /*
     * A relative BLOB_ROOT is resolved against the package root, found by
     * looking for it rather than by counting directories upwards.
     *
     * The count was `__dirname/../..`, which is right for `src/` under tsx and
     * right for `dist/`, and wrong for `dist-scenarios/` - where the scenario
     * seed compiles to one level deeper. So the seed wrote every challan it
     * drew into `dist-scenarios/.storage`, a directory the running API never
     * reads, and every paper on a seeded case was a 404 that the database
     * swore was there. Whichever build layout this file finds itself in, the
     * package.json above it is the same one.
     */
    const appRoot = packageRoot()
    const driver = driverFor(process.env)
    this.store =
      driver === 'azure'
        ? AzureBlobStore.fromEnvironment()
        : driver === 'postgres'
          ? new PostgresBlobStore(this.prisma)
          : new LocalBlobStore(LocalBlobStore.rootFrom(process.env['BLOB_ROOT'], appRoot))

    this.logger.log(`Documents live in ${this.store.kind}: ${this.store.describe()}`)

    if (this.store.kind === 'local disk' && process.env['NODE_ENV'] === 'production') {
      this.logger.warn(
        'Documents are on the instance filesystem, which App Service does not persist. ' +
          'Unset BLOB_DRIVER, or give this environment a container, before anybody uploads anything they need again.',
      )
    }
  }

  /**
   * Writes bytes and returns the key, hash and size to record against them.
   * The hash is what makes a stored document verifiable years later.
   */
  async put(key: string, bytes: Buffer): Promise<StoredBlob> {
    return this.store.put(blobKey(key), bytes)
  }

  async get(key: string): Promise<Buffer> {
    return this.store.get(blobKey(key))
  }

  /**
   * Whether the bytes are actually here.
   *
   * A database restored into an environment whose blob store is empty is a
   * normal situation, not a corruption, and "this document is not in this
   * environment" is a far more useful thing to be told than a 500.
   */
  async has(key: string): Promise<boolean> {
    return this.store.has(blobKey(key))
  }

  /**
   * Take a blob back out.
   *
   * Compensation only: a paper written before a transaction that then rolled
   * back is a blob nothing will ever point at. Never a way to delete a
   * document of record — those are cancelled, not removed.
   */
  async discard(key: string): Promise<void> {
    try {
      await this.store.delete(blobKey(key))
    } catch (error) {
      // A blob that will not delete is litter, not a failure: the act it was
      // compensating for has already been undone.
      this.logger.warn(`Could not discard ${key}: ${(error as Error).message}`)
    }
  }

  /** What to say at boot, and on `/health`. */
  get driver(): string {
    return this.store.kind
  }

  get storageRoot(): string {
    return this.store.describe()
  }

  async reachable(): Promise<boolean> {
    return this.store.reachable()
  }

  /**
   * Where a thing lives. Keys are grouped so an auditor asked for everything
   * about one case can be handed one folder, and they are always built with
   * forward slashes: `node:path.join` produces backslashes on Windows, and a
   * blob name with one in it is a different blob on Azure than it is on a
   * developer's machine.
   */
  pathForAttachment(requestRef: string, documentTypeCode: string, fileName: string): string {
    return blobKey('attachments', sanitise(requestRef), `${documentTypeCode}-${Date.now()}-${sanitise(fileName)}`)
  }

  pathForChallan(challanNumber: string, version: number): string {
    return blobKey('challans', `${sanitise(challanNumber)}-v${version}.pdf`)
  }

  pathForSignedChallan(challanNumber: string): string {
    return blobKey('challans', `${sanitise(challanNumber)}-signed.pdf`)
  }

  /** The movement's own papers — pickup request, e-way bill request — by the number they serve. */
  pathForLegSheet(challanNumber: string, kind: string): string {
    return blobKey('challans', `${sanitise(challanNumber)}-${sanitise(kind)}.json`)
  }
}

/** Keeps a user-supplied file name usable as a blob name segment. */
function sanitise(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120)
}
