/**
 * The product catalogue.
 *
 * A requestor picks a catalogue item, where it is collected from, and -- since
 * 29-Sep-2026 (Shashank: "Allow requester to choose specific unit. When Sales
 * Admin reviews, they can change the unit") -- which unit: each slot carries
 * the unit's name and what it moves at, and the desk may still swap it at the
 * review. Holder names stay behind the Sales Admin role in the inventory
 * module, and a slot never names a customer. The slots endpoint
 * supersedes the older counts-only doctrine deliberately: a requestor now sees
 * where free stock stands (city, not customer) because the nearest unit is the
 * suggestion that saves a truck.
 *
 * hsnCode and gstRate are surfaced as nullable because we have not been given
 * them for every product. A challan cannot be generated without them, and
 * showing the gap is how it gets filled.
 */

import { Controller, Get, Module, Param, Query } from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import { PrismaService } from '../infrastructure/prisma.service'
import { availabilityLabel, isBookable, isInStock, standsAtCustomer, type UnitCustody } from '../domain/availability'

/** One division where the units agree, nothing where they do not. */
function divisionOf(units: readonly { division: string | null }[]): string | null {
  const seen = new Set(units.map((unit) => unit.division).filter(Boolean))
  return seen.size === 1 ? ([...seen][0] as string) : null
}

/**
 * What a unit of this product moves at — of the units that can be booked.
 *
 * The list gives a value per unit, and units of the same catalogue number do
 * not always agree: an older one depreciated to the list's 10,000 and a newer
 * one still at its book value. It used to take the lowest over every unit, so
 * GENE PULSER 6310008 said "₹10,000 and up" while the only free unit moved at
 * ₹2,81,854 and the 10,000 one was out with a customer. Now it reads only the
 * units the caller passes — the free ones — and gives the range they span.
 */
function movesAt(
  units: readonly { valueForMovement: unknown }[],
): { low: string; high: string; varies: boolean } | null {
  const values = units
    .map((unit) => (unit.valueForMovement === null || unit.valueForMovement === undefined ? null : Number(unit.valueForMovement)))
    .filter((value): value is number => value !== null && Number.isFinite(value))
  if (!values.length) return null
  const low = Math.min(...values)
  const high = Math.max(...values)
  return { low: String(low), high: String(high), varies: low !== high }
}

/** The category words a browse may ask for, and the stored value that makes a product one. */
const BROWSE: Readonly<Record<string, 'INSTRUMENT' | 'ACCESSORY' | 'SOFTWARE'>> = {
  Instrument: 'INSTRUMENT',
  Accessories: 'ACCESSORY',
  Software: 'SOFTWARE',
}
import {
  pickupPointsOf,
  rankCandidateSlots,
  returnByDate,
  slotTier,
  type SlotPlace,
} from '../domain/slotting'
import { rankByCatalogueNumber } from '../domain/catalogue-search'
import { categoryOfUnits } from '../domain/demo-inventory-sheet'
import { caseClock } from '../domain/clocks'
import { OriginService } from '../infrastructure/origin.service'
import { SettingsService } from '../infrastructure/settings.service'
import { NotFoundError } from '../common/domain-error'
import { unitLabel } from '../domain/unit-label'

/** Everything the slot maths needs about one unit, in one Prisma shape. */
const SLOT_STATUS_SELECT = {
  status: true,
  currentCaseId: true,
  currentLocation: { select: { id: true, name: true, addressLines: true, city: true, stateCode: true, pincode: true } },
  currentLeg: {
    select: {
      status: true,
      shipToAddressId: true,
      shipToAddress: { select: { name: true, addressLines: true, city: true, stateCode: true, pincode: true } },
      /*
       * Every unit the movement it stands on carries. A movement a unit can be
       * taken from has its challan -- it was drawn at the approval -- so its
       * lines are the box, and a unit that travels with others is not offered
       * alone (see `isAvailableToPromise`).
       */
      lines: { select: { asset: { select: { id: true, serialNumber: true, assetNumber: true, unitNumber: true } } } },
    },
  },
  currentCase: {
    select: {
      status: true,
      firstDispatchedAt: true,
      grnAt: true,
      statutoryLimitDays: true,
      statutoryDueDate: true,
      /*
       * Which case a booking of this unit would join, and whose it is.
       *
       * A unit released in the field is bookable from where it stands, and the
       * movement belongs to the case it is already on, because the statutory
       * clock does not restart when an instrument changes hands out there. It
       * is the largest thing the product does without being asked, and nothing
       * on the row said it.
       */
      caseRef: true,
      requestor: { select: { displayName: true } },
      /**
       * A return already raised on this case, if any.
       *
       * A raised return has not moved the box. The unit standing at a customer
       * with its paperwork drawn is still the nearest one to the next booking in
       * that city, and until a carrier is actually booked it can still be taken
       * from there — see isReleasedInTheField.
       */
      legs: {
        where: { direction: 'RETURN', status: { notIn: ['CANCELLED', 'REJECTED'] } },
        orderBy: { legSequence: 'desc' },
        take: 1,
        select: { status: true },
      },
    },
  },
} satisfies Prisma.AssetStatusSelect

/** One unit, as both the catalogue rows and the slot picker select it. */
type UnitForSlotting = {
  id: string
  status: Prisma.AssetStatusGetPayload<{ select: typeof SLOT_STATUS_SELECT }> | null
}

/**
 * Where the booking is going, as the ranking needs it.
 *
 * Home stands in only when nothing at all was asked for. Filling the blanks
 * from home the other way round is what made a New Delhi delivery read Chennai
 * stock as "same state": the caller never said Tamil Nadu, and inventing it
 * promoted the hub above units that really were nearby.
 */
function destinationFrom(
  query: { city?: string; stateCode?: string; pincode?: string },
  home: { city: string; stateCode: string | null },
): SlotPlace {
  const city = query.city?.trim() ?? ''
  const stateCode = query.stateCode?.trim() ?? ''
  const pincode = query.pincode?.trim() ?? ''
  if (!city && !stateCode && !pincode) return { city: home.city, stateCode: home.stateCode, pincode: null }
  return { city, stateCode: stateCode || null, pincode: pincode || null }
}

@Controller('products')
export class CatalogueController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly origin: OriginService,
    private readonly settings: SettingsService,
  ) {}

  /** Custody + the statutory clock, as isBookable wants them. */
  private bookability(asset: {
    id: string
    status: {
      status: string
      currentCaseId: string | null
      currentLeg: {
        status: string
        lines?: { asset: { id: string; serialNumber: string | null; assetNumber: string | null; unitNumber: number } | null }[]
      } | null
      currentCase: {
        status: string
        firstDispatchedAt: Date | null
        grnAt: Date | null
        statutoryLimitDays: number
        caseRef?: string
        requestor?: { displayName: string } | null
        legs?: { status: string }[]
      } | null
    } | null
  }): { custody: UnitCustody; clock: { elapsedDays: number | null; limitDays: number } | null } {
    const custody: UnitCustody = {
      status: asset.status?.status ?? 'AVAILABLE',
      currentCaseId: asset.status?.currentCaseId ?? null,
      liveLegStatus: asset.status?.currentLeg?.status ?? null,
      caseIsOpen: asset.status?.currentCase?.status === 'OPEN' || asset.status?.currentCase?.status === 'AT_RISK',
      pendingReturnStatus: asset.status?.currentCase?.legs?.[0]?.status ?? null,
      travelsWith: (asset.status?.currentLeg?.lines ?? [])
        .flatMap((line) => (line.asset && line.asset.id !== asset.id ? [unitLabel(line.asset)] : [])),
    }
    const currentCase = asset.status?.currentCase
    const clock = currentCase
      ? {
          elapsedDays: caseClock(
            {
              firstDispatchedAt: currentCase.firstDispatchedAt,
              grnAt: currentCase.grnAt,
              statutoryLimitDays: currentCase.statutoryLimitDays,
            },
            new Date(),
          ).elapsedDays,
          limitDays: currentCase.statutoryLimitDays,
        }
      : null
    return { custody, clock }
  }

  /**
   * Where every bookable unit of one product would be collected from.
   *
   * Shared by the two endpoints that ask the same question at different
   * resolutions: a catalogue row says *where* free stock stands, the picker
   * says *which* units. One implementation, so a row can never advertise a
   * place the picker would then refuse to offer.
   */
  private candidatesFor(
    units: readonly UnitForSlotting[],
    ctx: {
      home: { id: string; name: string; addressLines: string; city: string; stateCode: string | null; pincode: string | null }
      destination: SlotPlace
      bufferDays: number
      blockPastStatutory: boolean
      today: Date
    },
  ) {
    return units
      .map((asset) => {
        const { custody, clock } = this.bookability(asset)
        if (!isBookable(custody, clock, ctx.blockPastStatutory)) return null

        // The same predicate the filter used, so a unit standing in a lab is
        // never labelled as standing on the Chennai shelf.
        const inField =
          !!asset.status?.currentLeg?.shipToAddress &&
          standsAtCustomer(custody.liveLegStatus, custody.pendingReturnStatus)
        const standing = inField
          ? asset.status!.currentLeg!.shipToAddress!
          : (asset.status?.currentLocation ?? ctx.home)
        const atHub = !inField && (asset.status?.currentLocation?.id ?? ctx.home.id) === ctx.home.id

        /**
         * The only date this unit can honestly promise.
         *
         * Not the category's allowance: that measures the demo, and the demo
         * starts when this instrument is installed at its next customer — a
         * date nobody knows while somebody is still choosing a slot. What *is*
         * known is the wall a unit already in the field is up against, because
         * its case is running and the statutory limit does not reset when the
         * instrument moves on. A unit on the shelf carries no such deadline, so
         * it carries no date, and the form says so.
         */
        /**
         * Which pickup point this unit would be collected from.
         *
         * One request cannot straddle two of these: a booking is one pickup,
         * one waybill, one docket to one person, and two units standing in
         * different cities is two of everything. The key is what the rule
         * compares; the label is what a person is shown when it refuses.
         */
        const pickupKey = inField
          ? `site:${asset.status!.currentLeg!.shipToAddressId}`
          : `loc:${asset.status?.currentLocation?.id ?? ctx.home.id}`
        const pickupLabel = `${standing.name}, ${standing.city}`

        return {
          slotId: asset.id,
          city: standing.city,
          stateCode: standing.stateCode ?? null,
          pincode: standing.pincode ?? null,
          /*
           * The street, carried through to the picker.
           *
           * A collection point is a place somebody drives a van to, and the
           * booking form that goes to the carrier prints the address. The row
           * only ever said "Chennai demo room, Chennai", which is a name.
           */
          addressLines: standing.addressLines ?? null,
          pickupKey,
          pickupLabel,
          atHub,
          inField,
          // Said on the row, because it is decided by the row. See the select.
          joinsCaseRef: inField ? (asset.status?.currentCase?.caseRef ?? null) : null,
          joinsCaseOf: inField ? (asset.status?.currentCase?.requestor?.displayName ?? null) : null,
          returnBy: inField
            ? returnByDate({
                today: ctx.today,
                categoryDays: null,
                caseDueDate: asset.status?.currentCase?.statutoryDueDate ?? null,
                bufferDays: ctx.bufferDays,
              })
            : null,
        }
      })
      .filter((c): c is NonNullable<typeof c> => c !== null)
  }

  /**
   * The catalogue, answered against a destination.
   *
   * The destination is optional and defaults to home, but a booking that knows
   * where it is going gets a materially better answer: each row says *where*
   * its free units stand, nearest first. That is not decoration — one request
   * is one pickup point, so the first thing added narrows every row after it,
   * and a person choosing needs to see the constraint before they hit it.
   */
  @Get()
  async search(
    @Query('q') q?: string,
    @Query('city') city?: string,
    @Query('stateCode') stateCode?: string,
    @Query('pincode') pincode?: string,
    @Query('category') category?: string,
    @Query('limit') limitParam?: string,
  ) {
    const needle = q?.trim()
    /*
     * Browsing by kind, on the server. The chips used to filter, in the
     * browser, the first 25 products alphabetically — five instruments and no
     * software — so "Software" said nothing matched and "Instrument" showed
     * five A-to-B things. A product is of a kind by the same rule that names
     * its category (four catalogue numbers mix accessories and instruments and
     * read as instruments), and a browse pages on with "Show more".
     */
    const kind = category && BROWSE[category] ? category : null
    const limit = Math.min(Math.max(Number(limitParam) || 25, 1), 200)
    const blockPastStatutory = await this.settings.blockBookingPastStatutory()
    const home = await this.origin.originWarehouse()
    const bufferDays = await this.settings.returnBufferDays()
    const today = new Date()
    const destination = destinationFrom({ city, stateCode, pincode }, home)

    /*
     * A catalogue number is an identity, and typing one finds that thing.
     *
     * The clause matched it all along; the ordering threw it away. Twenty-five
     * rows, sorted by description, so a number whose product happens to sort
     * late came back below twenty-five descriptions that also contained the
     * digits — and Jorja, searching by the first column of his own workbook,
     * got a list without the row he was looking for in it.
     *
     * So the number leads: exact first, then a prefix, then everything the
     * words matched. Ranked here rather than in SQL because it is a rank over
     * twenty-five rows, and a raw query for that would be a second place the
     * catalogue can be searched from.
     */
    const matching = needle
      ? {
          OR: [
            { catalogueNumber: { contains: needle, mode: 'insensitive' as const } },
            { description: { contains: needle, mode: 'insensitive' as const } },
          ],
        }
      : {}

    const products = await this.prisma.product.findMany({
      where: {
        isActive: true,
        ...matching,
        ...(kind ? { assets: { some: { isActive: true, category: BROWSE[kind] } } } : {}),
      },
      // A browse by kind reads past the rows the naming rule will drop.
      take: needle || kind ? 400 : limit,
      orderBy: { description: 'asc' },
      include: {
        assets: {
          where: { isActive: true },
          select: {
            id: true,
            isSerialised: true,
            // What the unit is called: its serial, else Finance's number, else DIMS's.
            serialNumber: true,
            assetNumber: true,
            unitNumber: true,
            // What the business's own list says this thing is and is worth.
            category: true,
            division: true,
            valueForMovement: true,
            netBookValue: true,
            // Custody, plus the leg and case it is out on: a unit whose holder
            // has finished with it is free to promise from where it stands —
            // unless it has already overstayed its statutory days, in which
            // case it is not offered at all.
            status: { select: SLOT_STATUS_SELECT },
            // Colleagues who asked for this unit first. A soft reserve does not
            // block anybody, so the row says who else wants it rather than
            // hiding it.
            reservations: {
              where: { status: 'REQUESTED' },
              select: { reservedBy: { select: { displayName: true } } },
            },
          },
        },
      },
    })

    // The number leads. Ranked after the query because it is a rank over a
    // couple of hundred rows, and a raw query would be a second place the
    // catalogue can be searched from.
    const ranked = rankByCatalogueNumber(products, needle ?? '')
      .filter((product) => !kind || categoryOfUnits(product.assets.map((unit) => unit.category)) === kind)
      .slice(0, limit)

    return ranked.map((product) => {
      const units = product.assets

      /**
       * Two counts, and the requestor is shown the larger one.
       *
       * `inStock` is what the warehouse reconciles. `bookable` includes every
       * unit a holder has finished with, wherever it is standing, minus any
       * unit past its statutory days — the same rule the slots endpoint
       * offers, so the chip never promises what the picker will not show.
       */
      const bookability = units.map((a) => this.bookability(a))
      const free = units.filter((_, i) =>
        isBookable(bookability[i]!.custody, bookability[i]!.clock, blockPastStatutory),
      )
      const bookable = free.length
      const inStock = bookability.filter(({ custody }) => isInStock(custody)).length

      const pickups = pickupPointsOf(
        rankCandidateSlots(
          this.candidatesFor(units, { home, destination, bufferDays, blockPastStatutory, today }),
          destination,
        ),
        destination,
      )
      const askedBy = new Map(
        units.map((unit) => [unit.id, unit.reservations.map((r) => r.reservedBy.displayName)] as const),
      )
      const unitOf = new Map(units.map((unit) => [unit.id, unit] as const))

      return {
        id: product.id,
        catalogueNumber: product.catalogueNumber,
        description: product.description,
        hsnCode: product.hsnCode,
        gstRate: product.gstRate?.toString() ?? null,
        totalUnits: units.length,
        availableUnits: bookable,
        /** Free on the warehouse shelf, as distinct from free anywhere. */
        inStockUnits: inStock,
        /** Free, but out in the field — the difference between the two counts. */
        releasedInFieldUnits: Math.max(0, bookable - inStock),
        availabilityLabel: availabilityLabel(bookable, units.length),
        /**
         * Where those free units stand, nearest this destination first.
         *
         * Same maths as the picker, so the row and the picker cannot disagree.
         */
        pickups: pickups.map((point) => ({
          key: point.key,
          label: point.label,
          city: point.city,
          pincode: point.pincode,
          addressLines: point.addressLines,
          tier: point.tier,
          free: point.slots.length,
          earliestReturnBy: point.earliestReturnBy,
          /**
           * The units behind the place, ranked, so a booking can be bound to
           * one the moment somebody adds the product, and another chosen
           * without a second round trip: each by its name and what it moves at.
           */
          slots: point.slots.map((slot) => {
            const unit = unitOf.get(slot.slotId)
            return {
              slotId: slot.slotId,
              returnBy: slot.returnBy,
              inField: slot.inField,
              reservedBy: askedBy.get(slot.slotId) ?? [],
              unit: unit ? unitLabel(unit) : null,
              valueForMovement: unit?.valueForMovement?.toString() ?? null,
            }
          }),
          /** What a unit collected here moves at: its own units, not the product's. */
          movesAt: movesAt(units.filter((unit) => point.slots.some((slot) => slot.slotId === unit.id))),
          /** The case a booking from this place would join, where there is one. */
          joinsCaseRef: point.slots[0]?.joinsCaseRef ?? null,
          joinsCaseOf: point.slots[0]?.joinsCaseOf ?? null,
        })),
        /*
         * What the demo inventory list says about this thing, carried to the
         * row where it is chosen. It was all held and none of it shown, so a
         * requestor picked blind and the first anybody heard of a missing HSN
         * was a greyed-out button at the review.
         */
        category: categoryOfUnits(units.map((unit) => unit.category)),
        division: divisionOf(units),
        // What the free units move at; with none free, what the rest would.
        movesAt: movesAt(free.length ? free : units),
        readyForChallan: !!product.hsnCode && product.gstRate !== null,
      }
    })
  }

  /**
   * The slots a booking picks from: where free stock stands, nearest the
   * destination first. No serials, no holder names, no customer names — and the
   * reserver names shown are Acme colleagues who asked before you (their
   * soft reserve does not block yours; Sales Admin breaks the tie at review).
   *
   * The purpose is not asked for any more. It used to set each slot's return-by
   * date from the category's allowance, which measured the wrong thing: the
   * allowance is the length of a demo, and the demo begins at an installation
   * that has not happened yet.
   */
  @Get(':id/slots')
  async slots(
    @Param('id') id: string,
    @Query('city') city?: string,
    @Query('stateCode') stateCode?: string,
    @Query('pincode') pincode?: string,
  ) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: {
        assets: {
          where: { isActive: true },
          select: {
            id: true,
            status: { select: SLOT_STATUS_SELECT },
            reservations: {
              where: { status: 'REQUESTED' },
              select: { reservedBy: { select: { displayName: true } } },
            },
          },
        },
      },
    })
    if (!product) throw new NotFoundError('That product')

    const home = await this.origin.originWarehouse()
    const bufferDays = await this.settings.returnBufferDays()
    const blockPastStatutory = await this.settings.blockBookingPastStatutory()
    const today = new Date()

    const destination = destinationFrom({ city, stateCode, pincode }, home)

    const candidates = this.candidatesFor(product.assets, {
      home,
      destination,
      bufferDays,
      blockPastStatutory,
      today,
    })
    /** The colleagues who asked first, looked up per unit at response time. */
    const askedBy = new Map(
      product.assets.map((asset) => [asset.id, asset.reservations.map((r) => r.reservedBy.displayName)] as const),
    )

    const ranked = rankCandidateSlots(candidates, destination)

    return {
      productId: product.id,
      catalogueNumber: product.catalogueNumber,
      description: product.description,
      destination,
      slots: ranked.map((slot) => ({
        slotId: slot.slotId,
        city: slot.city,
        stateCode: slot.stateCode,
        pincode: slot.pincode,
        pickupKey: slot.pickupKey,
        pickupLabel: slot.pickupLabel,
        tier: slotTier(slot, destination),
        inField: slot.inField,
        joinsCaseRef: slot.joinsCaseRef,
        joinsCaseOf: slot.joinsCaseOf,
        atHub: slot.atHub,
        returnBy: slot.returnBy,
        reservedBy: askedBy.get(slot.slotId) ?? [],
      })),
    }
  }

  /**
   * Sets the HSN code and GST rate on one product.
   *
   * These arrive in bulk from Finance Master Data, and the import is what will
   * normally write them. This endpoint is the same seam for a single product:
   * audited, validated, and reversible. Without either, a challan cannot be
   * generated at all — which is correct, and is why there has to be a way to
   * supply them that does not need a release.
   */
}

@Module({ controllers: [CatalogueController] })
export class CatalogueModule {}
