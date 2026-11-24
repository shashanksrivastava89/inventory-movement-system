/**
 * Inventory — the serial-level view of the register with live custody laid
 * over it, plus blocking.
 *
 * DemoAsset is master data written by imports; AssetStatus is custody written
 * only by transactions. This module reads both together and writes only the
 * second, which is what keeps a monthly Finance import from silently resetting
 * where an instrument actually is (AP-1).
 */

import { Body, Controller, Get, Module, Param, Post, Query } from '@nestjs/common'
import { IsOptional, IsString, MaxLength } from 'class-validator'
import type { Prisma } from '@prisma/client'
import { AuditService } from '../infrastructure/audit.service'
import { OriginService } from '../infrastructure/origin.service'
import { PrismaService } from '../infrastructure/prisma.service'
import { isAvailableToPromise, isInStock, isReleasedInTheField, whyNotPromisable } from '../domain/availability'
import { ReservationService } from './reservation.service'
import { Roles, User, type CurrentUser } from '../common/identity'
import { DomainError, NotFoundError } from '../common/domain-error'
import { readUnitNumber, unitLabel } from '../domain/unit-label'
import { countRegister, outOf, standingOf } from '../domain/register'
import { goingToOf, type Claim } from '../domain/going-to'
import { wordForCategory } from '../domain/demo-inventory-sheet'
import { AssetSearchDto } from '../common/queries'

class BlockAssetDto {
  @IsString() @MaxLength(64) reasonCode!: string
  @IsOptional() @IsString() @MaxLength(500) note?: string
}

class UnblockAssetDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string
}

class ChangeLocationDto {
  @IsString() locationId!: string
  @IsOptional() @IsString() @MaxLength(500) note?: string
}

/**
 * The A4 grid's filters.
 *
 * `status` and `division` were plain strings cast into Prisma enums at the
 * query, so `?status=AVAILBLE` reached the database as a value it has never
 * heard of and came back a 500. They are enums here, which makes the same typo
 * a 400 naming the eight statuses that exist.
 */
class SearchDto extends AssetSearchDto {}

@Controller('assets')
export class InventoryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly origin: OriginService,
  ) {}

  /**
   * The whole fleet in six numbers.
   *
   * "How many are out versus in the warehouse" is the question Sales Admin is
   * actually asked — on the phone, by their manager, by Finance — and until now
   * answering it meant opening the register and counting a table. One groupBy,
   * cheap enough to sit on the landing screen.
   */
  /**
   * The register counted by its one rule (`domain/register.ts`): every active
   * unit, a unit with no custody row on the shelf, so the parts add up to the
   * whole and to what the unit list below says row by row. It grouped the
   * custody rows instead, and left INACTIVE out of every part.
   */
  @Get('fleet')
  async fleet() {
    const units = await this.prisma.demoAsset.findMany({
      where: { isActive: true },
      select: { status: { select: { status: true } } },
    })
    const count = countRegister(units.map((unit) => unit.status?.status))
    return {
      total: count.total,
      onTheShelf: count.shelf,
      out: outOf(count),
      beingPacked: count.packing,
      onTheRoad: count.road,
      atCustomers: count.customer,
      outOfAction: count.blocked,
    }
  }

  /**
   * The A4 grid. Returns custody, the case an instrument is out on, and both
   * clocks, because "where is instrument X and how many days has it been out"
   * is the question nobody could answer before this system existed.
   */
  @Get()
  async search(@Query() query: SearchDto) {
    const needle = query.q?.trim()
    const byNumber = readUnitNumber(needle ?? '')
    const where: Prisma.DemoAssetWhereInput = {
      isActive: true,
      ...(query.division ? { division: query.division } : {}),
      ...(needle
        ? {
            OR: [
              { serialNumber: { contains: needle, mode: 'insensitive' } },
              { description1: { contains: needle, mode: 'insensitive' } },
              { inventoryNumber: { contains: needle, mode: 'insensitive' } },
              { assetNumber: { contains: needle, mode: 'insensitive' } },
              // "DIMS-00042" or "42": a unit by DIMS's own number.
              ...(typeof byNumber === 'number' ? [{ unitNumber: byNumber }] : []),
            ],
          }
        : {}),
      ...(query.status && query.status !== 'All' ? { status: { status: query.status } } : {}),
    }

    const [total, rows] = await Promise.all([
      this.prisma.demoAsset.count({ where }),
      this.prisma.demoAsset.findMany({
        where,
        /*
         * Every unit. It was the first 200 by name, with no way to reach the
         * rest short of searching for one: UAT holds 370, so 170 never showed
         * (28-Sep-2026). The screen draws fifty at a time and searches what it
         * holds; the bound is a safety valve, far past any register there is.
         */
        take: 5000,
        orderBy: [{ description1: 'asc' }, { unitNumber: 'asc' }],
        include: {
          status: {
            include: {
              currentLocation: { select: { name: true, city: true } },
              currentCase: {
                select: {
                  id: true,
                  caseRef: true,
                  firstDispatchedAt: true,
                  grnAt: true,
                  statutoryLimitDays: true,
                },
              },
              currentLeg: {
                select: {
                  dispatchedAt: true,
                  legMaxDurationDays: true,
                  legDueDate: true,
                  shipToAddress: { select: { city: true } },
                },
              },
            },
          },
          product: { select: { catalogueNumber: true, hsnCode: true, gstRate: true } },
        },
      }),
    ])

    const claims = await this.claimsOnUnitsBeingPacked(rows)
    const now = new Date()
    return {
      total,
      shown: rows.length,
      rows: rows.map((asset) => {
        const status = asset.status
        const demoCase = status?.currentCase
        const caseDays = demoCase?.firstDispatchedAt
          ? Math.max(
              0,
              Math.floor(
                ((demoCase.grnAt ?? now).getTime() - demoCase.firstDispatchedAt.getTime()) / 86_400_000,
              ),
            )
          : null
        const legDays = status?.currentLeg?.dispatchedAt
          ? Math.max(0, Math.floor((now.getTime() - status.currentLeg.dispatchedAt.getTime()) / 86_400_000))
          : null

        return {
          id: asset.id,
          assetNumber: asset.assetNumber,
          unitNumber: asset.unitNumber,
          catalogueNumber: asset.inventoryNumber,
          description: asset.description1,
          // A third of the register has no serial: DIMS numbers those, and the label reads it.
          serialNumber: asset.serialNumber,
          isSerialised: asset.isSerialised,
          category: wordForCategory(asset.category),
          division: asset.division,
          netBookValue: asset.netBookValue.toString(),
          valueForMovement: asset.valueForMovement?.toString() ?? null,
          hsnCode: asset.product?.hsnCode ?? null,
          gstRate: asset.product?.gstRate?.toString() ?? null,
          /*
           * Its custody, serial or not. A unit with no serial read QTY_TRACKED
           * here, which the screen drew on the shelf: UAT's NETWORK SWITCH L567,
           * committed to a booking, was the one "out" missing from the Out list
           * (29-Sep-2026, "28 out" over 27 rows).
           */
          status: status?.status ?? 'AVAILABLE',
          location: status?.currentLocation?.name ?? null,
          /** The city it stands in: the live leg's destination when out, the shelf's city otherwise. */
          city: status?.currentLeg?.shipToAddress?.city ?? status?.currentLocation?.city ?? null,
          /**
           * Where it is going, for a unit being packed: the city of the booking holding it. Custody
           * names no movement until the dispatch, so `city` is still the shelf (`domain/going-to.ts`).
           */
          goingTo: goingToOf(status?.status, claims.get(asset.id) ?? []),
          blockReasonCode: status?.blockReasonCode ?? null,
          blockNote: status?.blockNote ?? null,
          caseRef: demoCase?.caseRef ?? null,
          caseId: demoCase?.id ?? null,
          caseDays,
          caseLimitDays: demoCase?.statutoryLimitDays ?? null,
          legDays,
          legMaxDurationDays: status?.currentLeg?.legMaxDurationDays ?? null,
        }
      }),
    }
  }

  /**
   * The holds on every unit being packed, in one query rather than one per
   * unit, grouped by unit. Only the booking knows where such a unit is going;
   * `goingToOf` says which hold is the booking's. A return leg carries its
   * booking's id too, so only the forward movements are read.
   */
  private async claimsOnUnitsBeingPacked(
    units: readonly { id: string; status: { status: string } | null }[],
  ): Promise<Map<string, Claim[]>> {
    const packing = units.filter((unit) => standingOf(unit.status?.status) === 'packing').map((unit) => unit.id)
    const claims = new Map<string, Claim[]>()
    if (!packing.length) return claims

    const holds = await this.prisma.reservation.findMany({
      where: { assetId: { in: packing }, status: { in: ['ACTIVE', 'CONSUMED'] } },
      select: {
        assetId: true,
        status: true,
        demoRequest: {
          select: {
            shipToAddress: { select: { city: true } },
            legs: { where: { direction: 'FORWARD' }, select: { status: true } },
          },
        },
      },
    })
    for (const hold of holds) {
      const claim: Claim = { status: hold.status, legs: hold.demoRequest.legs, city: hold.demoRequest.shipToAddress?.city }
      claims.set(hold.assetId, [...(claims.get(hold.assetId) ?? []), claim])
    }
    return claims
  }

  /** Availability for one catalogue number — the chip on the request form. */
  // Serials and holder names live behind the Sales Admin role. The requestor's
  // view of the same stock is the slots endpoint, which shows cities only.
  @Get('availability/:catalogueNumber')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  async availability(@Param('catalogueNumber') catalogueNumber: string) {
    const home = await this.origin.originWarehouse()
    const assets = await this.prisma.demoAsset.findMany({
      where: { inventoryNumber: catalogueNumber, isActive: true },
      include: {
        status: {
          include: {
            currentCase: { select: { caseRef: true, status: true } },
            currentLocation: { select: { name: true } },
            // Where it actually is, and whether its holder has finished with
            // it. Both decide whether this row can be picked.
            currentLeg: {
              select: {
                status: true,
                releasedAt: true,
                shipToAddress: { select: { name: true, city: true } },
                // The box it stands in: a unit that travels with others is not free on its own.
                lines: { select: { asset: { select: { id: true, serialNumber: true, assetNumber: true, unitNumber: true } } } },
              },
            },
          },
        },
        reservations: {
          where: { status: 'ACTIVE' },
          include: {
            reservedBy: { select: { displayName: true } },
            demoRequest: { select: { requestRef: true } },
          },
        },
      },
    })

    const custodyOf = (asset: (typeof assets)[number]) => ({
      status: asset.status?.status ?? 'AVAILABLE',
      currentCaseId: asset.status?.currentCaseId ?? null,
      liveLegStatus: asset.status?.currentLeg?.status ?? null,
      caseIsOpen: asset.status?.currentCase?.status === 'OPEN' || asset.status?.currentCase?.status === 'AT_RISK',
      travelsWith: (asset.status?.currentLeg?.lines ?? [])
        .flatMap((line) => (line.asset && line.asset.id !== asset.id ? [unitLabel(line.asset)] : [])),
    })

    return {
      catalogueNumber,
      total: assets.length,
      available: assets.filter((a) => isAvailableToPromise(custodyOf(a))).length,
      inStock: assets.filter((a) => isInStock(custodyOf(a))).length,
      units: assets.map((asset) => {
        const hold = asset.reservations[0]
        const custody = custodyOf(asset)
        const released = isReleasedInTheField(custody)
        // Released and free on its own: not one of a pair, which goes on with the rest or not at all.
        const free = released && isAvailableToPromise(custody)

        /**
         * Where it is standing, not where it is registered.
         *
         * A released unit at a customer is pickable, and the whole reason Sales
         * Admin picks one unit over another is that it is already in the right
         * part of the country. Showing "Chennai demo room" for it would make
         * that decision impossible.
         */
        const place = released
          ? [asset.status?.currentLeg?.shipToAddress?.name, asset.status?.currentLeg?.shipToAddress?.city]
              .filter(Boolean)
              .join(', ')
          : (asset.status?.currentLocation?.name ?? home.name)

        return {
          assetId: asset.id,
          serialNumber: asset.serialNumber,
          // Its serial, else Finance's number, else DIMS's: never blank for a unit DIMS added.
          unit: unitLabel(asset),
          // Released reads as available, because that is what it is now -- unless it travels with others.
          status: free ? 'AVAILABLE' : (asset.status?.status ?? 'AVAILABLE'),
          location: place || home.name,
          /** Set when it is free but not on the shelf — it ships from there. */
          releasedInField: released,
          netBookValue: asset.netBookValue.toString(),
          valueForMovement: asset.valueForMovement?.toString() ?? null,
          why: hold
            ? `Held by ${hold.reservedBy.displayName} for ${hold.demoRequest.requestRef}`
            : free
              ? `Demo finished on ${asset.status?.currentCase?.caseRef ?? 'its case'} — it moves on from here`
              : // A block note says why this unit specifically is out of action —
                // "With service for repair, per the daily inventory list" tells
                // Sales Admin something "With service." does not. The generic
                // sentence is the fallback, not the preference.
                (asset.status?.blockNote ??
                whyNotPromisable(custody, asset.status?.currentCase?.caseRef ?? null) ??
                null),
        }
      }),
    }
  }

  @Post(':id/block')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  async block(@Param('id') id: string, @Body() dto: BlockAssetDto, @User() actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const status = await tx.assetStatus.findUnique({ where: { assetId: id } })
      if (!status) throw new NotFoundError('That unit')

      // Blocking something already reserved is allowed but is an explicit,
      // warned action — the reservation holder has to be told.
      if (status.status === 'RESERVED') {
        throw new DomainError(
          'ASSET_RESERVED_CANNOT_BLOCK',
          'This unit is reserved for a live request. Release the hold first, so whoever is holding it finds out.',
          { assetId: id },
        )
      }

      const updated = await tx.assetStatus.update({
        where: { assetId: id },
        data: {
          status: 'BLOCKED',
          blockReasonCode: dto.reasonCode,
          blockNote: dto.note ?? null,
          blockedByUserId: actor.id,
          blockedAt: new Date(),
        },
      })
      await tx.assetStatusHistory.create({
        data: {
          assetId: id,
          fromStatus: status.status,
          toStatus: 'BLOCKED',
          reason: dto.reasonCode,
          actorUserId: actor.id,
        },
      })
      await this.audit.recordChanges(tx, {
        entityType: 'AssetStatus',
        entityId: id,
        action: 'ASSET_BLOCKED',
        actor,
        changes: [
          { field: 'status', from: status.status, to: 'BLOCKED' },
          { field: 'blockReasonCode', from: status.blockReasonCode, to: dto.reasonCode },
        ],
      })
      return updated
    })
  }

  @Post(':id/unblock')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  async unblock(@Param('id') id: string, @Body() dto: UnblockAssetDto, @User() actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const status = await tx.assetStatus.findUnique({ where: { assetId: id } })
      if (!status) throw new NotFoundError('That unit')
      if (status.status !== 'BLOCKED' && status.status !== 'WITH_SERVICE') {
        throw new DomainError('ASSET_NOT_BLOCKED', 'This unit is not blocked.', { assetId: id })
      }

      const updated = await tx.assetStatus.update({
        where: { assetId: id },
        data: { status: 'AVAILABLE', blockReasonCode: null, blockNote: null, blockedAt: null, blockedByUserId: null },
      })
      await tx.assetStatusHistory.create({
        data: {
          assetId: id,
          fromStatus: status.status,
          toStatus: 'AVAILABLE',
          reason: dto.note ?? 'Unblocked',
          actorUserId: actor.id,
        },
      })
      await this.audit.recordChanges(tx, {
        entityType: 'AssetStatus',
        entityId: id,
        action: 'ASSET_UNBLOCKED',
        actor,
        changes: [{ field: 'status', from: status.status, to: 'AVAILABLE' }],
      })
      return updated
    })
  }

  @Post(':id/location')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  async changeLocation(@Param('id') id: string, @Body() dto: ChangeLocationDto, @User() actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const status = await tx.assetStatus.findUnique({ where: { assetId: id } })
      if (!status) throw new NotFoundError('That unit')

      const updated = await tx.assetStatus.update({
        where: { assetId: id },
        data: { currentLocationId: dto.locationId },
      })
      await tx.assetStatusHistory.create({
        data: {
          assetId: id,
          fromStatus: status.status,
          toStatus: status.status,
          fromLocationId: status.currentLocationId,
          toLocationId: dto.locationId,
          reason: dto.note ?? 'Location corrected',
          actorUserId: actor.id,
        },
      })
      await this.audit.recordChanges(tx, {
        entityType: 'AssetStatus',
        entityId: id,
        action: 'ASSET_LOCATION_CHANGED',
        actor,
        changes: [{ field: 'currentLocationId', from: status.currentLocationId, to: dto.locationId }],
      })
      return updated
    })
  }

  /** The custody chain — what an auditor asks for. */
  @Get(':id/history')
  history(@Param('id') id: string) {
    return this.prisma.assetStatusHistory.findMany({
      where: { assetId: id },
      orderBy: { occurredAt: 'desc' },
      take: 200,
    })
  }
}

@Module({
  controllers: [InventoryController],
  providers: [ReservationService],
  exports: [ReservationService],
})
export class InventoryModule {}
