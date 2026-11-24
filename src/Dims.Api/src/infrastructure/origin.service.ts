/**
 * The one place that answers "where is home?".
 *
 * Exactly one Location row carries isOriginWarehouse — the database enforces
 * that (UX_Location_SingleOriginWarehouse) — but half the codebase used to
 * findFirst for it and the other half papered over an empty join with a
 * hardcoded 'Chennai demo room' string, three different spellings of it.
 * Every screen says the same name and the same city because they all ask here.
 *
 * The row is master data that changes somewhere between never and once, so it
 * is cached briefly; a transaction that needs the row for a foreign key reads
 * it through its own tx and skips the cache.
 */

import { Injectable, Logger } from '@nestjs/common'
import { DomainError } from '../common/domain-error'
import { shipToIsLocation, type LocationMatch } from '../domain/direction'
import { PrismaService, type Tx } from './prisma.service'

const CACHE_TTL_MS = 60_000

type OriginWarehouse = NonNullable<Awaited<ReturnType<PrismaService['location']['findFirst']>>>

@Injectable()
export class OriginService {
  private readonly logger = new Logger(OriginService.name)
  private cached: OriginWarehouse | null = null
  private cachedAt = 0

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Which of our locations a ship-to address is, if any.
   *
   * This is the fact the direction rule runs on, so it is answered in one place
   * and by id first. The name match is the old rule; when it is the only thing
   * that fires, that row predates the id and is logged so the fallback can be
   * removed once nothing is hitting it.
   */
  async resolveShipToLocation(
    tx: Tx,
    shipToAddressId: string,
  ): Promise<{ locationId: string | null; matchedBy: LocationMatch | null }> {
    const shipTo = await tx.shipToAddress.findUnique({
      where: { id: shipToAddressId },
      select: { id: true, locationId: true, partyType: true, name: true, gstin: true, pincode: true },
    })
    if (!shipTo) return { locationId: null, matchedBy: null }

    const locations = await tx.location.findMany({
      where: { isActive: true },
      select: { id: true, name: true, gstin: true, pincode: true },
    })
    for (const location of locations) {
      const matchedBy = shipToIsLocation(shipTo, location)
      if (!matchedBy) continue
      if (matchedBy === 'BY_NAME') {
        this.logger.warn(`Ship-to ${shipTo.id} resolved to location ${location.id} by name only — a row from before locationId`)
      }
      return { locationId: location.id, matchedBy }
    }
    return { locationId: null, matchedBy: null }
  }

  async originWarehouse(tx?: Tx): Promise<OriginWarehouse> {
    if (!tx && this.cached && Date.now() - this.cachedAt < CACHE_TTL_MS) return this.cached

    const db = tx ?? this.prisma
    const origin = await db.location.findFirst({ where: { isOriginWarehouse: true } })
    if (!origin) throw new DomainError('NO_ORIGIN_WAREHOUSE', 'No origin warehouse is configured.')

    if (!tx) {
      this.cached = origin
      this.cachedAt = Date.now()
    }
    return origin
  }
}
