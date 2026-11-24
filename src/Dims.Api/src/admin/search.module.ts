/**
 * The search box in the header, which until now searched nothing.
 *
 * It was an `<input>` with a placeholder and no handler — so "it currently looks
 * like it searches the entire application" was exactly right about the
 * impression and exactly wrong about the behaviour. This is building it.
 *
 * Scope is the whole application, as the placeholder always implied, and the
 * panel says so rather than leaving it to be inferred. One query runs across
 * every reference a person might have written on a piece of paper or been given
 * on the phone:
 *
 *   request reference, case reference, challan number, e-way bill number,
 *   serial number, asset number, customer, requestor, the admin holding it,
 *   product description and catalogue number.
 *
 * Results are grouped by what they are and each one knows where it lives, so
 * choosing a hit lands on the right screen with the right row already open —
 * `go(screen, focusId)` already carries that.
 *
 * Deliberately not a ranked relevance engine. Somebody types a serial or half a
 * customer name and wants the thing; a scoring model would make that less
 * predictable, not more useful.
 */

import { Controller, Get, Module, Query } from '@nestjs/common'
import { OriginService } from '../infrastructure/origin.service'
import { PrismaService } from '../infrastructure/prisma.service'
import { expandSearchTerms } from '../domain/customer-search'
import { unitLabel } from '../domain/unit-label'

/** Where a hit lives, so the caller can navigate without a second lookup. */
export interface SearchHit {
  readonly kind: 'request' | 'case' | 'challan' | 'unit' | 'customer'
  readonly id: string
  /** What to show as the headline. */
  readonly label: string
  /** One line of context, so two similar hits are distinguishable. */
  readonly detail: string
  /** Which field the query actually matched, said plainly. */
  readonly matchedOn: string
  readonly screen: 'a2' | 'a3' | 'a5' | 'a4' | 'x3' | 'a6'
  readonly focusId: string
}

/** Anything shorter finds half the database and helps nobody. */
const MIN_QUERY = 2
const PER_GROUP = 8

@Controller('search')
export class SearchController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly origin: OriginService,
  ) {}

  @Get()
  async search(@Query('q') q?: string) {
    const query = (q ?? '').trim()
    if (query.length < MIN_QUERY) {
      return { query, scope: 'Everything in DIMS', tooShort: true, total: 0, hits: [] as SearchHit[] }
    }

    const like = { contains: query, mode: 'insensitive' as const }

    /**
     * Customers get the alias treatment the typeahead already has: somebody
     * typing AIIMS should find ALL INDIA INST, because that is what the master
     * spells and nobody says.
     */
    const customerTerms = expandSearchTerms(query)

    const [requests, cases, legs, units, customers] = await Promise.all([
      this.prisma.demoRequest.findMany({
        where: {
          OR: [
            { requestRef: like },
            { requestor: { displayName: like } },
            { customer: { name: like } },
            { lines: { some: { product: { OR: [{ description: like }, { catalogueNumber: like }] } } } },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: PER_GROUP,
        include: {
          requestor: { select: { displayName: true } },
          customer: { select: { name: true } },
          category: { select: { name: true } },
          lines: { include: { product: { select: { description: true, catalogueNumber: true } } } },
        },
      }),

      this.prisma.demoCase.findMany({
        where: {
          OR: [
            { caseRef: like },
            { requestor: { displayName: like } },
            { customer: { name: like } },
            { asset: { OR: [{ serialNumber: like }, { assetNumber: like }, { description1: like }] } },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: PER_GROUP,
        include: {
          asset: { select: { description1: true, serialNumber: true, assetNumber: true, unitNumber: true } },
          requestor: { select: { displayName: true } },
          legs: { orderBy: { legSequence: 'desc' }, take: 1, include: { shipToAddress: { select: { name: true } } } },
        },
      }),

      // A challan number is the single most likely thing to be quoted, because
      // it is the number printed on the paper travelling with the box.
      this.prisma.movementLeg.findMany({
        where: { OR: [{ challanNumber: like }, { ewayBillNumber: like }] },
        orderBy: { challanDate: 'desc' },
        take: PER_GROUP,
        include: {
          demoCase: { select: { id: true, caseRef: true, asset: { select: { description1: true } } } },
          shipToAddress: { select: { name: true } },
        },
      }),

      this.prisma.demoAsset.findMany({
        where: {
          isActive: true,
          OR: [{ serialNumber: like }, { assetNumber: like }, { inventoryNumber: like }, { description1: like }],
        },
        take: PER_GROUP,
        include: {
          status: { include: { currentCase: { select: { caseRef: true } }, currentLocation: { select: { name: true } } } },
        },
      }),

      this.prisma.customer.findMany({
        where: { OR: customerTerms.map((term) => ({ name: { contains: term, mode: 'insensitive' as const } })) },
        take: PER_GROUP,
        select: { id: true, name: true, city: true, sapCustomerCode: true, isSapSourced: true },
      }),
    ])

    const hits: SearchHit[] = []

    for (const r of requests) {
      const product = r.lines[0]?.product
      hits.push({
        kind: 'request',
        id: r.id,
        label: r.requestRef,
        detail: `${product?.description ?? 'no product'} for ${r.customer?.name ?? 'no customer'} · ${r.requestor.displayName} · ${r.status.toLowerCase().replace(/_/g, ' ')}`,
        matchedOn: matchedOn(query, [
          ['reference', r.requestRef],
          ['requestor', r.requestor.displayName],
          ['customer', r.customer?.name],
          ['product', product?.description],
          ['catalogue number', product?.catalogueNumber],
        ]),
        // A request still being worked belongs on the review screen; an
        // approved one has its challan already, so it lands on the dispatch
        // desk — focused by its case, which is what the desk lists by.
        screen: r.status === 'APPROVED' && r.demoCaseId ? 'a3' : 'a2',
        focusId: r.status === 'APPROVED' && r.demoCaseId ? r.demoCaseId : r.id,
      })
    }

    const home = await this.origin.originWarehouse()

    for (const c of cases) {
      hits.push({
        kind: 'case',
        id: c.id,
        label: c.caseRef,
        detail: `${c.asset.description1} · ${unitLabel(c.asset)} · ${c.legs[0]?.shipToAddress.name ?? home.city} · ${c.status.toLowerCase()}`,
        matchedOn: matchedOn(query, [
          ['reference', c.caseRef],
          ['serial', c.asset.serialNumber],
          ['asset number', c.asset.assetNumber],
          ['instrument', c.asset.description1],
          ['requestor', c.requestor.displayName],
        ]),
        screen: 'x3',
        focusId: c.id,
      })
    }

    for (const leg of legs) {
      hits.push({
        kind: 'challan',
        id: leg.id,
        label: leg.challanNumber ?? leg.ewayBillNumber ?? leg.id,
        detail: `${leg.demoCase.caseRef} · ${leg.demoCase.asset.description1} · to ${leg.shipToAddress.name} · ${leg.status.toLowerCase().replace(/_/g, ' ')}`,
        matchedOn: matchedOn(query, [
          ['challan number', leg.challanNumber],
          ['e-way bill', leg.ewayBillNumber],
        ]),
        screen: 'a6',
        focusId: leg.id,
      })
    }

    for (const asset of units) {
      hits.push({
        kind: 'unit',
        id: asset.id,
        label: unitLabel(asset),
        detail: `${asset.description1} · ${asset.status?.status.toLowerCase().replace(/_/g, ' ') ?? 'available'}${
          asset.status?.currentCase ? ` on ${asset.status.currentCase.caseRef}` : ''
        } · ${asset.status?.currentLocation?.name ?? home.name}`,
        matchedOn: matchedOn(query, [
          ['serial', asset.serialNumber],
          ['asset number', asset.assetNumber],
          ['catalogue number', asset.inventoryNumber],
          ['instrument', asset.description1],
        ]),
        screen: 'a4',
        focusId: asset.id,
      })
    }

    for (const customer of customers) {
      hits.push({
        kind: 'customer',
        id: customer.id,
        label: customer.name,
        detail: `${customer.city ?? 'no city'} · ${customer.sapCustomerCode ?? 'not in SAP'}${
          customer.isSapSourced ? '' : ' · added here'
        }`,
        // Named as an alias hit when the typed text is not in the name at all,
        // so a result that looks wrong explains itself.
        matchedOn: customer.name.toLowerCase().includes(query.toLowerCase()) ? 'the customer name' : 'a known alias',
        screen: 'a5',
        focusId: customer.id,
      })
    }

    return {
      query,
      scope: 'Everything in DIMS — requests, cases, challans, units and customers',
      tooShort: false,
      total: hits.length,
      hits,
    }
  }
}

/**
 * Which field the query matched, in the words a person would use.
 *
 * Without it two hits with the same customer name are indistinguishable, and a
 * hit found through an alias looks like a mistake.
 */
function matchedOn(query: string, candidates: readonly [string, string | null | undefined][]): string {
  const needle = query.toLowerCase()
  for (const [label, value] of candidates) {
    if (value && value.toLowerCase().includes(needle)) return 'the ' + label
  }
  return 'a related field'
}

@Module({ controllers: [SearchController] })
export class SearchModule {}
