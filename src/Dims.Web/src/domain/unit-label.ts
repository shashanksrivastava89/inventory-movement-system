/**
 * What a unit is called, wherever a screen names one.
 *
 * Its serial, where it has one; else Finance's asset number; else DIMS's own
 * number. The screens used to write `serialNumber ?? assetNumber` by hand,
 * which comes out blank for exactly the units DIMS adds itself -- no serial,
 * and no asset number because Finance has never heard of them. The API's copy
 * (`src/Dims.Api/src/domain/unit-label.ts`) says the same, and a test holds
 * the two together.
 */

export interface Nameable {
  readonly serialNumber: string | null
  readonly assetNumber: string | null
  readonly unitNumber: number
}

/** DIMS's number as it is shown and written: DIMS-00042. */
export function unitNumberWord(unitNumber: number): string {
  return `DIMS-${String(unitNumber).padStart(5, '0')}`
}

/** The name a person reads for this unit. */
export function unitLabel(unit: Nameable): string {
  return unit.serialNumber || unit.assetNumber || unitNumberWord(unit.unitNumber)
}
