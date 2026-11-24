/**
 * A day as this product writes it: `03-Aug-2026` (blueprint C-5).
 *
 * Spelled out rather than asked of `toLocaleDateString`, because the answer
 * to that depends on which ICU the runtime carries: newer ones write
 * September as "Sept", and a date that changes shape with the Node version is
 * not a format. Read in UTC, which is how every day in DIMS is kept.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

export function dayLabel(at: Date): string {
  const day = String(at.getUTCDate()).padStart(2, '0')
  return `${day}-${MONTHS[at.getUTCMonth()]}-${at.getUTCFullYear()}`
}
