/**
 * Indian formatting. Blueprint convention C-5: all money is decimal, all dates
 * are stored UTC and displayed IST, all currency is INR with explicit
 * formatting. The business reads these figures off a Delivery Challan, so the
 * grouping and the wording have to match what they already sign.
 */

/**
 * Rupees with lakh grouping: 189871 becomes ₹1,89,871 — not ₹189,871.
 * The last three digits group as a thousand, everything left of them groups
 * in pairs. Design brief section 7 is explicit about this.
 */
export function inr(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—'
  const negative = n < 0
  const s = String(Math.round(Math.abs(n)))
  const last3 = s.slice(-3)
  const rest = s.slice(0, -3)
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3
  return `${negative ? '-' : ''}₹${grouped}`
}

const ONES = [
  '', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen',
] as const

const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'] as const

function underHundred(x: number): string {
  if (x < 20) return ONES[x] ?? ''
  const tens = TENS[Math.floor(x / 10)] ?? ''
  const unit = x % 10
  return unit ? `${tens}-${ONES[unit]}` : tens
}

function underThousand(x: number): string {
  const hundreds = Math.floor(x / 100)
  if (!hundreds) return underHundred(x)
  const remainder = x % 100
  return `${ONES[hundreds]} hundred${remainder ? ` ${underHundred(remainder)}` : ''}`
}

/**
 * Amount in words, Indian numbering — crore, lakh, thousand. This line is
 * printed on the challan, so it reads as a sentence: "Rupees one lakh
 * eighty-nine thousand eight hundred seventy-one only".
 */
export function amountInWords(value: number): string {
  const n = Math.round(value)
  if (!n) return 'Rupees zero only'

  const crore = Math.floor(n / 10000000)
  const lakh = Math.floor(n / 100000) % 100
  const thousand = Math.floor(n / 1000) % 100
  const hundreds = n % 1000

  const parts: string[] = []
  if (crore) parts.push(`${underHundred(crore)} crore`)
  if (lakh) parts.push(`${underHundred(lakh)} lakh`)
  if (thousand) parts.push(`${underHundred(thousand)} thousand`)
  if (hundreds) parts.push(underThousand(hundreds))

  const sentence = `Rupees ${parts.join(' ')} only`
  return sentence.charAt(0).toUpperCase() + sentence.slice(1)
}

/** A clamped percentage string for the two clock bars: pct(96, 180) === '53%'. */
export function pct(value: number, total: number): string {
  if (!total) return '0%'
  return `${Math.max(0, Math.min(100, Math.round((value / total) * 100)))}%`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

/** Dates read as 03-Aug-2026 throughout, per the design brief. */
export function ddMmmYyyy(date: Date): string {
  const day = String(date.getDate()).padStart(2, '0')
  return `${day}-${MONTHS[date.getMonth()]}-${date.getFullYear()}`
}

/**
 * A timestamp on one line: 12-Aug-2026 10:04. Used where the audit trail and
 * the import history need the time as well as the day, since "who changed this
 * and when" is usually answered in minutes rather than days.
 */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—'
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  return `${ddMmmYyyy(date)} ${time}`
}

/** A date on its own, tolerant of the API's ISO strings and of nulls. */
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—'
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : ddMmmYyyy(date)
}

/** "just now", "2h ago", "3d ago" — enough to pick out the one you just raised. */
export function relativeTime(value: string | Date | null | undefined, now: Date = new Date()): string {
  if (!value) return ''
  const ms = now.getTime() - new Date(value).getTime()
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 2) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}
