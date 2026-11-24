/**
 * The deployed driver: bytes in an Azure Blob container.
 *
 * Two ways in, and the choice is a deployment setting rather than a code path:
 *
 *   AZURE_STORAGE_CONNECTION_STRING   a Key Vault reference on UAT, and
 *                                     `UseDevelopmentStorage=true` against
 *                                     Azurite in a test
 *   AZURE_STORAGE_ACCOUNT_URL         with the App Service's managed identity,
 *                                     which is what production should use —
 *                                     no secret to rotate and no secret to leak
 *
 * The container is per environment (`AZURE_STORAGE_CONTAINER`, default
 * `dims`), because a UAT restore that reached into production's documents
 * would be a very bad afternoon.
 */

import { createHash } from 'node:crypto'
import { BlobServiceClient, type ContainerClient } from '@azure/storage-blob'
import { DefaultAzureCredential } from '@azure/identity'
import { assertUsableKey, type BlobStore, type StoredBlob } from './blob-store'

export class AzureBlobStore implements BlobStore {
  readonly kind = 'Azure Blob'

  private readonly container: ContainerClient
  private readonly containerName: string
  private readonly account: string
  /** The container is created at most once per process, on first use. */
  private ready: Promise<void> | null = null

  constructor(options: {
    readonly connectionString?: string | undefined
    readonly accountUrl?: string | undefined
    readonly container?: string | undefined
  }) {
    this.containerName = options.container ?? 'dims'
    const service = options.connectionString
      ? BlobServiceClient.fromConnectionString(options.connectionString)
      : new BlobServiceClient(options.accountUrl ?? '', new DefaultAzureCredential())
    this.account = service.accountName || (options.accountUrl ?? 'the storage account')
    this.container = service.getContainerClient(this.containerName)
  }

  /** True when this environment is configured for Azure at all. */
  static configured(env: NodeJS.ProcessEnv = process.env): boolean {
    return Boolean(env['AZURE_STORAGE_CONNECTION_STRING'] ?? env['AZURE_STORAGE_ACCOUNT_URL'])
  }

  static fromEnvironment(env: NodeJS.ProcessEnv = process.env): AzureBlobStore {
    return new AzureBlobStore({
      ...(env['AZURE_STORAGE_CONNECTION_STRING'] ? { connectionString: env['AZURE_STORAGE_CONNECTION_STRING'] } : {}),
      ...(env['AZURE_STORAGE_ACCOUNT_URL'] ? { accountUrl: env['AZURE_STORAGE_ACCOUNT_URL'] } : {}),
      ...(env['AZURE_STORAGE_CONTAINER'] ? { container: env['AZURE_STORAGE_CONTAINER'] } : {}),
    })
  }

  describe(): string {
    return `${this.account} container ${this.containerName}`
  }

  private async open(): Promise<void> {
    this.ready ??= this.container.createIfNotExists().then(() => undefined)
    await this.ready
  }

  async put(key: string, bytes: Buffer): Promise<StoredBlob> {
    assertUsableKey(key)
    await this.open()
    /*
     * `ifNoneMatch: '*'` — write only if nothing is there.
     *
     * A document of record is written once, and the sha256 recorded beside it
     * is what makes it verifiable years later. An overwrite that succeeded
     * quietly would make that hash a lie, so the store refuses instead.
     */
    await this.container.getBlockBlobClient(key).uploadData(bytes, {
      conditions: { ifNoneMatch: '*' },
      blobHTTPHeaders: { blobContentType: 'application/octet-stream' },
    })
    return {
      blobPath: key,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      sizeBytes: bytes.byteLength,
    }
  }

  async get(key: string): Promise<Buffer> {
    assertUsableKey(key)
    await this.open()
    return this.container.getBlockBlobClient(key).downloadToBuffer()
  }

  async has(key: string): Promise<boolean> {
    try {
      assertUsableKey(key)
      await this.open()
      return await this.container.getBlockBlobClient(key).exists()
    } catch {
      return false
    }
  }

  async delete(key: string): Promise<void> {
    assertUsableKey(key)
    await this.open()
    await this.container.getBlockBlobClient(key).deleteIfExists()
  }

  async reachable(): Promise<boolean> {
    try {
      await this.open()
      return await this.container.exists()
    } catch {
      return false
    }
  }
}
