/**
 * Rupees, written the way the business reads them.
 *
 * Lakh grouping, not thousands: ₹1,89,871 and never ₹189,871. The last three
 * digits group as a thousand and everything left of them groups in pairs. This
 * already exists on the front end (`lib/format.ts`) because the challan is read
 * on screen; it is needed here too now that the server composes messages people
 * read — an approval email quoting ₹189,871 would be quoting a number nobody in
 * the office writes.
 *
 * Formatting only. Money is Decimal or integer paise everywhere it is stored and
 * computed (C-5); this turns one of those into a string at the last moment and
 * never the other way round.
 */

export function inr(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—'

  const negative = value < 0
  const digits = String(Math.round(Math.abs(value)))
  const lastThree = digits.slice(-3)
  const rest = digits.slice(0, -3)
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${lastThree}` : lastThree

  return `${negative ? '-' : ''}₹${grouped}`
}
