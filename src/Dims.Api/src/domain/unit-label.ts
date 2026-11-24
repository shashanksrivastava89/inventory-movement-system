/**
 * What a unit is called, wherever one is named.
 *
 * Its serial, where it has one; else Finance's asset number; else DIMS's own
 * number. It used to be written out by hand as `serial ?? assetNumber` in a
 * dozen places on each side, which was right while every unit was on Finance's
 * register. DIMS keeps the demo inventory now, and a unit added here has no
 * asset number -- so a hand-written label would come out blank on exactly the
 * units nobody else has heard of. The SPA's copy (`src/Dims.Web/src/domain/
 * unit-label.ts`) says the same, and a test holds the two together.
 *
 * Pure (C-1).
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

/**
 * A unit number as somebody may have written it back: `DIMS-00042`, `dims 42`,
 * `42`. Anything else is not one, and blank is none.
 */
export function readUnitNumber(text: string): number | null | 'unreadable' {
  const trimmed = text.trim()
  if (!trimmed) return null
  const match = /^(?:dims[\s-]*)?0*(\d{1,9})$/i.exec(trimmed)
  if (!match) return 'unreadable'
  const value = Number(match[1])
  return Number.isSafeInteger(value) && value > 0 ? value : 'unreadable'
}
