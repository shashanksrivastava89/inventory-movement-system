/**
 * Movement valuation — FR-2.8, and what DIMS keeping the demo inventory made of it.
 *
 * The demo inventory list states what every unit moves at, in its own column,
 * "Value for Movement": 10,000 for an instrument whose book value is nil, 5,000
 * for an accessory, the book value where there is one — the business's numbers,
 * typed per row. DIMS applies no rule of its own: the figure on a challan is the
 * list's, and where the list says nothing the book value stands, and where
 * there is neither the challan is refused rather than defaulted, because a
 * silently invented figure on a GST document is worse than a stopped process.
 *
 * It used to prefer the book value whenever it was above nil, so 0883700R —
 * 24.47 on the books, 10,000 on the list — was offered in the picker at 10,000
 * and drawn on the challan at 24.47.
 */

import { Decimal } from 'decimal.js'

/** `SUPPLIED_NIL_VALUE` is kept for challans drawn before the list's value came first. */
export type ValuationSource = 'VALUE_FOR_MOVEMENT' | 'NBV' | 'SUPPLIED_NIL_VALUE' | 'OVERRIDE'

export interface ValuationInput {
  readonly netBookValue: Decimal.Value | null
  /** What the demo inventory list says the unit moves at. */
  readonly valueForMovement: Decimal.Value | null
  readonly overrideValue?: Decimal.Value | null
  readonly overrideReason?: string | null
}

export interface Valuation {
  readonly source: ValuationSource
  readonly unitValue: Decimal
  readonly explanation: string
  readonly overrideReason?: string
}

export class ValuationUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValuationUnavailableError'
  }
}

/**
 * Resolution order: an explicit override wins, then the list's Value for
 * Movement, then the book value where the list says nothing. Nothing is invented.
 */
export function resolveValuation(input: ValuationInput): Valuation {
  if (input.overrideValue !== null && input.overrideValue !== undefined) {
    if (!input.overrideReason?.trim()) {
      throw new ValuationUnavailableError('An overridden movement value needs a reason recorded against it.')
    }
    return {
      source: 'OVERRIDE',
      unitValue: new Decimal(input.overrideValue).toDecimalPlaces(2),
      explanation: 'Value overridden by Sales Admin, with a reason on the audit trail.',
      overrideReason: input.overrideReason,
    }
  }

  const listed =
    input.valueForMovement === null || input.valueForMovement === undefined ? null : new Decimal(input.valueForMovement)
  if (listed && listed.greaterThan(0)) {
    return {
      source: 'VALUE_FOR_MOVEMENT',
      unitValue: listed.toDecimalPlaces(2),
      explanation: 'Value for Movement, from the demo inventory list.',
    }
  }

  const nbv = input.netBookValue === null || input.netBookValue === undefined ? null : new Decimal(input.netBookValue)
  if (nbv && nbv.greaterThan(0)) {
    return {
      source: 'NBV',
      unitValue: nbv.toDecimalPlaces(2),
      explanation: 'Net book value, because the demo inventory list gives no value for moving it.',
    }
  }

  throw new ValuationUnavailableError(
    'The demo inventory list gives this unit no value for movement and it has no book value. ' +
      'A challan cannot be drawn until Master data says what it moves at.',
  )
}

