/**
 * The demo inventory, kept here (notes 4 and 5).
 *
 * Nothing upstream owns the demo inventory -- the register is a workbook
 * somebody maintains by hand -- so the business asked for DIMS to be the
 * record, with every row operation on Master data: add a unit, correct any of
 * its columns, take one off that was never booked, retire one that was. Each
 * is Sales Admin's or IT's, and each lands in the audit trail one row per
 * field, carrying what it said before.
 *
 * A unit is known by its catalogue number and its serial: one active unit per
 * pair, held by the database (UX_DemoAsset_ProductSerial) and checked here
 * first so the refusal can name the unit it collides with. A unit with no
 * serial is known by its DIMS number instead (`domain/unit-label.ts`).
 *
 * Products are written in one place. A new catalogue number made from the Add
 * sheet and one made by an import both go through `createProductInTx`, and
 * every later correction of an HSN or a rate through `editProduct` -- so there
 * is still one writer of the numbers a challan is taxed on, as there was when
 * this was the admin controller's.
 */

import { Injectable } from '@nestjs/common'
import { Prisma, type Product } from '@prisma/client'
import { DomainError, NotFoundError } from '../common/domain-error'
import type { CurrentUser } from '../common/identity'
import { categoryFromWord, normaliseSerial, wordForCategory } from '../domain/demo-inventory-sheet'
import { unitLabel } from '../domain/unit-label'
import { AuditService } from '../infrastructure/audit.service'
import { OriginService } from '../infrastructure/origin.service'
import { isUniqueViolation, PrismaService, type Tx } from '../infrastructure/prisma.service'

/** Acme India's company code, which every unit on Finance's register carries. */
export const DIMS_COMPANY_CODE = '3006'

/** The fields whose change is worth restating where the number came from. */
const TAXED = new Set(['hsnCode', 'gstRate', 'cessRate'])

/** An HSN code is 4, 6 or 8 digits. */
const HSN = /^\d{4}(\d{2})?(\d{2})?$/

type Change = { field: string; from: unknown; to: unknown }

/** Whether two nullable money columns say the same thing. */
function sameMoney(before: Prisma.Decimal | null, after: Prisma.Decimal | null): boolean {
  if (before === null || after === null) return before === after
  return before.equals(after)
}

export interface NewProduct {
  readonly catalogueNumber: string
  readonly description: string
  readonly hsnCode?: string | null | undefined
  readonly gstRate?: number | string | null | undefined
  readonly cessRate?: number | string | null | undefined
  readonly requiresInstallation?: boolean | null | undefined
}

export interface ProductEdit {
  readonly catalogueNumber?: string | undefined
  readonly description?: string | undefined
  readonly hsnCode?: string | undefined
  readonly gstRate?: number | null | undefined
  readonly cessRate?: number | null | undefined
  readonly requiresInstallation?: boolean | null | undefined
}

export interface NewUnit {
  /** An existing catalogue number, or a new one to make first. Exactly one. */
  readonly productId?: string | undefined
  readonly newProduct?: NewProduct | undefined
  readonly serialNumber?: string | undefined
  readonly description?: string | undefined
  readonly category?: string | undefined
  readonly division?: string | undefined
  readonly netBookValue?: number | undefined
  readonly movementValue?: number | null | undefined
  /** Where it stands. The demo room, unless somebody says otherwise. */
  readonly locationId?: string | undefined
}

export interface UnitEdit {
  /** Files the unit under another catalogue number DIMS already carries. */
  readonly catalogueNumber?: string | undefined
  readonly category?: string | undefined
  readonly division?: string | undefined
  readonly serialNumber?: string | undefined
  readonly description?: string | undefined
  readonly netBookValue?: number | undefined
  readonly movementValue?: number | null | undefined
}

/**
 * Where a unit stands that makes retiring it wrong: out on a case, claimed for
 * a booking, or on its way somewhere. Retiring is for a unit that is home.
 */
const BUSY = new Set(['RESERVED', 'COMMITTED', 'IN_TRANSIT_OUT', 'AT_DESTINATION', 'IN_TRANSIT_IN'])

@Injectable()
export class MasterUnitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly origin: OriginService,
  ) {}

  // ---- products ----------------------------------------------------------------

  /**
   * A new catalogue number. The one writer of a product's first HSN and rate,
   * whether the Add sheet asked for it or an import did; `source` says which,
   * because a rate on a challan has to be able to say where it came from.
   */
  async createProductInTx(tx: Tx, input: NewProduct, actor: CurrentUser, source: string): Promise<Product> {
    const catalogueNumber = input.catalogueNumber.trim()
    const description = input.description.trim()
    if (!catalogueNumber) throw new DomainError('REQUIRED', 'A new product needs its catalogue number.')
    if (!description) throw new DomainError('REQUIRED', `Catalogue number ${catalogueNumber} needs a description.`)

    const taken = await tx.product.findUnique({ where: { catalogueNumber }, select: { description: true } })
    if (taken) {
      throw new DomainError(
        'CATALOGUE_TAKEN',
        `Catalogue number ${catalogueNumber} is already in DIMS, as ${taken.description}. Pick it from the list.`,
      )
    }

    const hsnCode = input.hsnCode?.trim() || null
    if (hsnCode && !HSN.test(hsnCode)) {
      throw new DomainError('REQUIRED', `"${hsnCode}" is not an HSN code. An HSN code is 4, 6 or 8 digits.`)
    }
    const gstRate = rateOf(input.gstRate, 28, 'An IGST rate')
    const cessRate = rateOf(input.cessRate, 100, 'A cess rate')
    const taxed = hsnCode !== null || gstRate !== null || cessRate !== null

    const product = await tx.product.create({
      data: {
        catalogueNumber,
        description,
        hsnCode,
        gstRate,
        cessRate,
        requiresInstallation: input.requiresInstallation ?? null,
        ...(taxed ? { hsnSource: source, gstRateAsOf: new Date() } : {}),
      },
    })
    await this.audit.recordChanges(tx, {
      entityType: 'Product',
      entityId: product.id,
      action: 'PRODUCT_ADDED',
      actor,
      changes: [
        { field: 'catalogueNumber', from: null, to: catalogueNumber },
        { field: 'description', from: null, to: description },
        { field: 'hsnCode', from: null, to: hsnCode },
        { field: 'gstRate', from: null, to: gstRate?.toString() ?? null },
        { field: 'cessRate', from: null, to: cessRate?.toString() ?? null },
        { field: 'requiresInstallation', from: null, to: input.requiresInstallation ?? null },
      ],
    })
    return product
  }

  /**
   * Correcting one catalogue number, which is every unit of it.
   *
   * This is the only writer of an HSN code or a rate outside the import. There
   * used to be a second, `POST /products/:id/tax-details`, which no screen
   * ever called; two ways to write the number a challan is taxed on is one
   * more than a system should have. The catalogue number itself may be
   * respelled here -- v3 of the register restored five leading zeros -- and a
   * respelling moves every unit with it.
   */
  async editProduct(id: string, dto: ProductEdit, actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const product = await tx.product.findUnique({ where: { id } })
      if (!product) throw new NotFoundError('That product')

      const data: Prisma.ProductUpdateInput = {}
      const changes: Change[] = []

      const renamed = dto.catalogueNumber?.trim()
      if (renamed && renamed !== product.catalogueNumber) {
        const taken = await tx.product.findUnique({ where: { catalogueNumber: renamed }, select: { description: true } })
        if (taken) {
          throw new DomainError(
            'CATALOGUE_TAKEN',
            `Catalogue number ${renamed} is already in DIMS, as ${taken.description}. One catalogue number, one product.`,
          )
        }
        data.catalogueNumber = renamed
        changes.push({ field: 'catalogueNumber', from: product.catalogueNumber, to: renamed })
      }

      const described = dto.description?.trim()
      if (described && described !== product.description) {
        data.description = described
        changes.push({ field: 'description', from: product.description, to: described })
      }

      if (dto.hsnCode !== undefined) {
        const next = dto.hsnCode.trim() || null
        if (next !== product.hsnCode) {
          data.hsnCode = next
          changes.push({ field: 'hsnCode', from: product.hsnCode, to: next })
        }
      }

      for (const field of ['gstRate', 'cessRate'] as const) {
        const asked = dto[field]
        if (asked === undefined) continue
        const next = asked === null ? null : new Prisma.Decimal(asked)
        const before = product[field]
        if (sameMoney(before, next)) continue
        data[field] = next
        changes.push({ field, from: before?.toString() ?? null, to: next?.toString() ?? null })
      }

      if (dto.requiresInstallation !== undefined && dto.requiresInstallation !== product.requiresInstallation) {
        data.requiresInstallation = dto.requiresInstallation
        changes.push({ field: 'requiresInstallation', from: product.requiresInstallation, to: dto.requiresInstallation })
      }

      if (!changes.length) return { id, changed: 0 }

      /*
       * Who said so, and when. A rate on a challan drawn last March has to be
       * defensible next March, and "it is what the master holds" is only an
       * answer if the master can say where it got it.
       */
      if (changes.some((one) => TAXED.has(one.field))) {
        data.hsnSource = `Typed by ${actor.displayName}`
        data.gstRateAsOf = new Date()
      }

      await tx.product.update({ where: { id }, data })
      if (data.catalogueNumber) {
        // The register's own column for the catalogue number, carried on each unit.
        await tx.demoAsset.updateMany({ where: { productId: id }, data: { inventoryNumber: renamed } })
      }
      await this.audit.recordChanges(tx, { entityType: 'Product', entityId: id, action: 'TAX_DETAILS_SET', actor, changes })
      return { id, changed: changes.length }
    })
  }

  // ---- units -------------------------------------------------------------------

  /**
   * A unit DIMS did not have. Of a catalogue number it carries, or of a new one
   * made in the same breath -- one transaction, so a refused serial leaves no
   * product behind it.
   */
  async addUnit(dto: NewUnit, actor: CurrentUser) {
    if (!dto.productId === !dto.newProduct) {
      throw new DomainError('REQUIRED', 'Say which catalogue number this is a unit of: one DIMS has, or a new one.')
    }
    try {
      return await this.prisma.runInTransaction(async (tx) => {
        const product = dto.productId
          ? await tx.product.findFirst({ where: { id: dto.productId, isActive: true } })
          : await this.createProductInTx(tx, dto.newProduct!, actor, `Typed by ${actor.displayName}`)
        if (!product) throw new NotFoundError('That catalogue number')

        const serial = normaliseSerial(dto.serialNumber ?? '')
        await this.assertSerialFree(tx, product.id, product.catalogueNumber, serial, null)

        const category = dto.category ? categoryFromWord(dto.category) : 'INSTRUMENT'
        if (!category) throw new DomainError('REQUIRED', `"${dto.category}" is not Accessories, Instrument or Software.`)
        const division = dto.division ? (dto.division as 'LSG' | 'CDG') : null
        const description = dto.description?.trim() || product.description
        const origin = await this.origin.originWarehouse(tx)
        const standsAt = dto.locationId ?? origin.id

        const unit = await tx.demoAsset.create({
          data: {
            companyCode: DIMS_COMPANY_CODE,
            assetNumber: null,
            description1: description,
            serialNumber: serial,
            serialNumberRaw: dto.serialNumber?.trim() || null,
            inventoryNumber: product.catalogueNumber,
            productId: product.id,
            division,
            category,
            isSerialised: serial !== null,
            netBookValue: new Prisma.Decimal(dto.netBookValue ?? 0),
            valueForMovement:
              dto.movementValue === undefined || dto.movementValue === null ? null : new Prisma.Decimal(dto.movementValue),
          },
        })
        await tx.assetStatus.create({ data: { assetId: unit.id, status: 'AVAILABLE', currentLocationId: standsAt } })
        await tx.assetStatusHistory.create({
          data: {
            assetId: unit.id,
            fromStatus: null,
            toStatus: 'AVAILABLE',
            toLocationId: standsAt,
            reason: 'Added on Master data',
            actorUserId: actor.id,
          },
        })
        await this.audit.recordChanges(tx, {
          entityType: 'DemoAsset',
          entityId: unit.id,
          action: 'UNIT_ADDED',
          actor,
          changes: [
            { field: 'catalogueNumber', from: null, to: product.catalogueNumber },
            { field: 'serialNumber', from: null, to: serial },
            { field: 'description', from: null, to: description },
            { field: 'category', from: null, to: wordForCategory(category) },
            { field: 'division', from: null, to: division },
            { field: 'netBookValue', from: null, to: unit.netBookValue.toString() },
            { field: 'movementValue', from: null, to: unit.valueForMovement?.toString() ?? null },
          ],
        })
        return { id: unit.id, unitNumber: unit.unitNumber, label: unitLabel(unit), productId: product.id }
      })
    } catch (error) {
      throw this.serialRace(error, dto.serialNumber)
    }
  }

  /**
   * Correcting one unit. Absent means "leave it" and an empty string means
   * "clear it", so a form that sends only what the person touched cannot clear
   * something by not mentioning it, and two people correcting different
   * columns of one row do not undo each other.
   */
  async editUnit(id: string, dto: UnitEdit, actor: CurrentUser) {
    try {
      return await this.prisma.runInTransaction(async (tx) => {
        const unit = await tx.demoAsset.findUnique({ where: { id }, include: { product: true } })
        if (!unit) throw new NotFoundError('That unit')
        if (!unit.isActive) {
          throw new DomainError('UNIT_RETIRED', `${unitLabel(unit)} was retired, so it is no longer corrected here.`)
        }

        const data: Prisma.DemoAssetUncheckedUpdateInput = {}
        const changes: Change[] = []

        let product = unit.product
        const filedUnder = dto.catalogueNumber?.trim()
        if (filedUnder && filedUnder !== unit.product.catalogueNumber) {
          const next = await tx.product.findFirst({ where: { catalogueNumber: filedUnder, isActive: true } })
          if (!next) {
            throw new DomainError(
              'NOT_FOUND',
              `DIMS does not carry catalogue number ${filedUnder}. Add it with a unit first, or respell this one below.`,
            )
          }
          product = next
          data.productId = next.id
          data.inventoryNumber = next.catalogueNumber
          changes.push({ field: 'catalogueNumber', from: unit.product.catalogueNumber, to: next.catalogueNumber })
        }

        if (dto.category !== undefined) {
          const stored = categoryFromWord(dto.category)
          if (stored && stored !== unit.category) {
            data.category = stored
            changes.push({ field: 'category', from: wordForCategory(unit.category), to: dto.category })
          }
        }

        if (dto.division !== undefined) {
          const next = dto.division === '' ? null : (dto.division as 'LSG' | 'CDG')
          if (next !== unit.division) {
            data.division = next
            changes.push({ field: 'division', from: unit.division, to: next })
          }
        }

        let serial = unit.serialNumber
        if (dto.serialNumber !== undefined) {
          const next = normaliseSerial(dto.serialNumber)
          if (next !== unit.serialNumber) {
            serial = next
            data.serialNumber = next
            data.serialNumberRaw = dto.serialNumber.trim() || null
            data.isSerialised = next !== null
            changes.push({ field: 'serialNumber', from: unit.serialNumber, to: next })
          }
        }
        // The key is the pair, so a new catalogue number is checked as hard as a new serial.
        if (data.productId || data.serialNumber !== undefined) {
          await this.assertSerialFree(tx, product.id, product.catalogueNumber, serial, id)
        }

        const described = dto.description?.trim()
        if (described && described !== unit.description1) {
          data.description1 = described
          changes.push({ field: 'description', from: unit.description1, to: described })
        }

        if (dto.netBookValue !== undefined) {
          const next = new Prisma.Decimal(dto.netBookValue)
          if (!next.equals(unit.netBookValue)) {
            data.netBookValue = next
            changes.push({ field: 'netBookValue', from: unit.netBookValue.toString(), to: next.toString() })
          }
        }

        if (dto.movementValue !== undefined) {
          const next = dto.movementValue === null ? null : new Prisma.Decimal(dto.movementValue)
          const before = unit.valueForMovement
          if (!sameMoney(before, next)) {
            data.valueForMovement = next
            changes.push({ field: 'movementValue', from: before?.toString() ?? null, to: next?.toString() ?? null })
          }
        }

        if (!changes.length) return { id, changed: 0 }

        await tx.demoAsset.update({ where: { id }, data })
        await this.audit.recordChanges(tx, { entityType: 'DemoAsset', entityId: id, action: 'MASTER_EDITED', actor, changes })
        return { id, changed: changes.length }
      })
    } catch (error) {
      throw this.serialRace(error, dto.serialNumber)
    }
  }

  /**
   * Taking a unit off the list, where it was never booked: a row typed in by
   * mistake. A unit that has been on a booking keeps its record -- a challan,
   * a reservation, a case all point at it -- so it is retired instead, and the
   * refusal says so.
   */
  async removeUnit(id: string, actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const unit = await tx.demoAsset.findUnique({
        where: { id },
        include: {
          product: { select: { catalogueNumber: true } },
          _count: { select: { cases: true, legLines: true, reservations: true, requestLines: true } },
        },
      })
      if (!unit) throw new NotFoundError('That unit')
      const booked = unit._count.cases + unit._count.legLines + unit._count.reservations + unit._count.requestLines
      if (booked) {
        throw new DomainError(
          'UNIT_HAS_HISTORY',
          `${unitLabel(unit)} has been on a booking, so its record stays. Retire it instead.`,
        )
      }

      await this.audit.recordChanges(tx, {
        entityType: 'DemoAsset',
        entityId: id,
        action: 'UNIT_DELETED',
        actor,
        changes: [
          { field: 'catalogueNumber', from: unit.product.catalogueNumber, to: null },
          { field: 'serialNumber', from: unit.serialNumber, to: null },
          { field: 'description', from: unit.description1, to: null },
          { field: 'unitNumber', from: unit.unitNumber, to: null },
        ],
      })
      await tx.assetStatusHistory.deleteMany({ where: { assetId: id } })
      await tx.assetStatus.deleteMany({ where: { assetId: id } })
      await tx.demoAsset.delete({ where: { id } })
      return { id, removed: 'deleted' as const }
    })
  }

  /**
   * Retiring a unit that has a history: off the list and out of every picker,
   * its record kept. Only a unit that is home and unclaimed -- retiring one
   * out on a case would leave a challan pointing at nothing.
   */
  async retireUnit(id: string, reason: string, actor: CurrentUser) {
    const why = reason.trim()
    if (!why) throw new DomainError('REQUIRED', 'Say why the unit is being retired.')
    return this.prisma.runInTransaction(async (tx) => {
      const unit = await tx.demoAsset.findUnique({
        where: { id },
        include: {
          status: { include: { currentCase: { select: { caseRef: true } } } },
          reservations: {
            where: { status: { in: ['REQUESTED', 'ACTIVE'] } },
            select: { demoRequest: { select: { requestRef: true } } },
            take: 1,
          },
        },
      })
      if (!unit) throw new NotFoundError('That unit')
      if (!unit.isActive) throw new DomainError('UNIT_RETIRED', `${unitLabel(unit)} is already retired.`)

      const status = unit.status
      if (status?.currentCase) {
        throw new DomainError(
          'ASSET_IN_USE',
          `${unitLabel(unit)} is on ${status.currentCase.caseRef}. It can be retired once it is home and the case is closed.`,
        )
      }
      const claim = unit.reservations[0]?.demoRequest.requestRef
      if (claim || (status && BUSY.has(status.status))) {
        throw new DomainError(
          'ASSET_IN_USE',
          `${unitLabel(unit)} is claimed${claim ? ` for ${claim}` : ''}. Release it from the booking first.`,
        )
      }

      await tx.demoAsset.update({ where: { id }, data: { isActive: false, deactivationDate: new Date() } })
      if (status) {
        await tx.assetStatus.update({
          where: { assetId: id },
          data: { status: 'INACTIVE', blockNote: why, blockedByUserId: actor.id, blockedAt: new Date() },
        })
        await tx.assetStatusHistory.create({
          data: { assetId: id, fromStatus: status.status, toStatus: 'INACTIVE', reason: why, actorUserId: actor.id },
        })
      }
      await this.audit.recordChanges(tx, {
        entityType: 'DemoAsset',
        entityId: id,
        action: 'UNIT_RETIRED',
        actor,
        changes: [
          { field: 'isActive', from: true, to: false },
          { field: 'reason', from: null, to: why },
        ],
      })
      return { id, removed: 'retired' as const }
    })
  }

  /**
   * One active unit per catalogue number and serial. Checked here so the
   * refusal can say which unit already has it; the partial unique index is
   * what holds it when two people type the same serial at once.
   */
  private async assertSerialFree(
    tx: Tx,
    productId: string,
    catalogueNumber: string,
    serial: string | null,
    self: string | null,
  ): Promise<void> {
    if (!serial) return
    const taken = await tx.demoAsset.findFirst({
      where: { productId, serialNumber: serial, isActive: true, ...(self ? { id: { not: self } } : {}) },
      select: { serialNumber: true, assetNumber: true, unitNumber: true, description1: true },
    })
    if (taken) {
      throw new DomainError(
        'DUPLICATE_SERIAL',
        `${catalogueNumber} · ${serial} is already a unit${taken.assetNumber ? `, asset ${taken.assetNumber}` : ''} (${taken.description1}). A serial names one unit of its catalogue number.`,
      )
    }
  }

  /** The index's own refusal, when two people won the check at once. */
  private serialRace(error: unknown, serial: string | undefined): unknown {
    if (isUniqueViolation(error) && /UX_DemoAsset_ProductSerial/.test(String((error as Error).message))) {
      return new DomainError(
        'DUPLICATE_SERIAL',
        `Serial ${serial?.trim() ?? ''} was given to another unit of this catalogue number a moment ago.`,
      )
    }
    return error
  }
}

/** A rate, as the sheet or the file sent it: a number of per cent, bounded, or nothing. */
function rateOf(value: number | string | null | undefined, ceiling: number, what: string): Prisma.Decimal | null {
  if (value === null || value === undefined || value === '') return null
  const asNumber = Number(value)
  if (!Number.isFinite(asNumber) || asNumber < 0 || asNumber > ceiling) {
    throw new DomainError('REQUIRED', `${what} is a number of per cent from 0 to ${ceiling}.`)
  }
  return new Prisma.Decimal(value)
}
