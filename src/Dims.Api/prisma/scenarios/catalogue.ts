/**
 * Which instruments a scenario can actually book.
 *
 * Three conditions, and all three have bitten before:
 *
 *   The unit is free, serialised and active. A quantity-tracked accessory has
 *   no serial to bind, so a booking against one proves nothing about custody.
 *
 *   Its product carries an HSN code and a GST rate. Without them the challan
 *   is refused — correctly, because a delivery challan without a tax rate is
 *   not a document — and the scenario dies three steps after the one that was
 *   actually wrong. Of 188 seeded products only 68 have rates, because Finance
 *   has not supplied the rest; that is finding DATA-4 and the master-data
 *   import is what fixes it. Here it is simply a filter.
 *
 *   It stands at the origin warehouse. One request is one pickup point, so a
 *   booking that reaches for a unit standing at a customer is refused by the
 *   same rule the product screen enforces.
 */

import type { PrismaClient } from '@prisma/client'

export interface Unit {
  readonly assetId: string
  readonly productId: string
  readonly serialNumber: string
  readonly description: string
}

/**
 * Free units at the warehouse, newest serial last so repeated runs pick in a
 * stable order and a scenario's instrument does not change between runs.
 */
export async function freeUnits(
  prisma: PrismaClient,
  homeLocationId: string,
  want: number,
  /**
   * `false` asks for the opposite: a unit whose product the master carries
   * neither an HSN code nor a GST rate for. That booking can never be
   * approved - the challan is refused without a tax rate, correctly - so it
   * can only ever rest at the review, which is exactly the situation the
   * review's HSN and GST boxes exist for. 91 of the 188 seeded products are in
   * that state, so it is the common case rather than a contrivance.
   *
   * Neither, not either: a further 30 carry an HSN and no rate, which puts one
   * box on the screen filled and one empty. That is a real situation too and a
   * different scenario if it is ever wanted; asking for "either" got it by
   * accident and the box a spec meant to type into was already full.
   */
  rated = true,
): Promise<Unit[]> {
  const rows = await prisma.demoAsset.findMany({
    where: {
      isActive: true,
      serialNumber: { not: null },
      product: rated
        ? { hsnCode: { not: null }, gstRate: { not: null } }
        : { hsnCode: null, gstRate: null },
      status: {
        status: 'AVAILABLE',
        // A null location means "at home": nothing has moved it yet.
        OR: [{ currentLocationId: homeLocationId }, { currentLocationId: null }],
      },
    },
    orderBy: { serialNumber: 'asc' },
    take: want,
    select: {
      id: true,
      productId: true,
      serialNumber: true,
      description1: true,
      product: { select: { description: true } },
    },
  })

  // productId is nullable on the model because the asset register carries rows
  // the catalogue has never seen; the query above asks about the product, so
  // every row it returns has one.
  return rows
    .filter((row): row is typeof row & { productId: string } => row.productId !== null)
    .map((row) => ({
      assetId: row.id,
      productId: row.productId,
      serialNumber: row.serialNumber ?? '',
      description: row.product?.description || row.description1 || 'instrument',
    }))
}

/** How many bookable units exist at all — the ceiling on cases held open at once. */
export function describeSupply(units: Unit[]): string {
  const products = new Set(units.map((unit) => unit.productId))
  return `${units.length} free unit(s) across ${products.size} product(s)`
}
