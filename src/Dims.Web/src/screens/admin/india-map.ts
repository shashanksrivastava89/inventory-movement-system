/**
 * A schematic of India, by GST state code.
 *
 * Deliberately not a real map. A traced outline of 36 states would be a hundred
 * kilobytes of path data to answer one question — what is sitting where — and
 * would still need labels to be readable at this size. These are approximate
 * relative positions on a 100x100 grid: recognisably India, accurate enough to
 * point at, and small enough to read.
 *
 * Keyed by GST state code, which is what a ship-to address carries, so nothing
 * has to be matched by name.
 */

export interface StatePoint {
  readonly code: string
  readonly name: string
  /** Short label for the bubble, since 'Andhra Pradesh' will not fit in one. */
  readonly short: string
  readonly x: number
  readonly y: number
}

export const INDIA: readonly StatePoint[] = [
  { code: '01', name: 'Jammu and Kashmir', short: 'JK', x: 24, y: 7 },
  { code: '38', name: 'Ladakh', short: 'LA', x: 33, y: 6 },
  { code: '02', name: 'Himachal Pradesh', short: 'HP', x: 29, y: 13 },
  { code: '03', name: 'Punjab', short: 'PB', x: 21, y: 16 },
  { code: '04', name: 'Chandigarh', short: 'CH', x: 28, y: 20 },
  { code: '05', name: 'Uttarakhand', short: 'UK', x: 37, y: 19 },
  { code: '06', name: 'Haryana', short: 'HR', x: 24, y: 25 },
  { code: '07', name: 'Delhi', short: 'DL', x: 33, y: 26 },
  { code: '08', name: 'Rajasthan', short: 'RJ', x: 17, y: 29 },
  { code: '09', name: 'Uttar Pradesh', short: 'UP', x: 40, y: 29 },
  { code: '10', name: 'Bihar', short: 'BR', x: 53, y: 31 },
  { code: '11', name: 'Sikkim', short: 'SK', x: 61, y: 27 },
  { code: '12', name: 'Arunachal Pradesh', short: 'AR', x: 78, y: 25 },
  { code: '13', name: 'Nagaland', short: 'NL', x: 78, y: 32 },
  { code: '14', name: 'Manipur', short: 'MN', x: 76, y: 37 },
  { code: '15', name: 'Mizoram', short: 'MZ', x: 74, y: 42 },
  { code: '16', name: 'Tripura', short: 'TR', x: 69, y: 40 },
  { code: '17', name: 'Meghalaya', short: 'ML', x: 67, y: 34 },
  { code: '18', name: 'Assam', short: 'AS', x: 70, y: 29 },
  { code: '19', name: 'West Bengal', short: 'WB', x: 59, y: 37 },
  { code: '20', name: 'Jharkhand', short: 'JH', x: 51, y: 37 },
  { code: '21', name: 'Odisha', short: 'OD', x: 51, y: 45 },
  { code: '22', name: 'Chhattisgarh', short: 'CG', x: 43, y: 41 },
  { code: '23', name: 'Madhya Pradesh', short: 'MP', x: 32, y: 36 },
  { code: '24', name: 'Gujarat', short: 'GJ', x: 13, y: 39 },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu', short: 'DN', x: 16, y: 46 },
  { code: '27', name: 'Maharashtra', short: 'MH', x: 25, y: 48 },
  { code: '30', name: 'Goa', short: 'GA', x: 19, y: 56 },
  { code: '29', name: 'Karnataka', short: 'KA', x: 26, y: 61 },
  { code: '36', name: 'Telangana', short: 'TS', x: 33, y: 52 },
  { code: '37', name: 'Andhra Pradesh', short: 'AP', x: 39, y: 59 },
  { code: '31', name: 'Lakshadweep', short: 'LD', x: 11, y: 71 },
  { code: '32', name: 'Kerala', short: 'KL', x: 25, y: 73 },
  { code: '33', name: 'Tamil Nadu', short: 'TN', x: 33, y: 71 },
  { code: '34', name: 'Puducherry', short: 'PY', x: 39, y: 67 },
  { code: '35', name: 'Andaman and Nicobar Islands', short: 'AN', x: 62, y: 63 },
]

const BY_CODE = new Map(INDIA.map((s) => [s.code, s]))

export function stateAt(code: string | null | undefined): StatePoint | undefined {
  return code ? BY_CODE.get(code) : undefined
}

/**
 * Bubble radius from a count.
 *
 * Square-rooted so that ten units do not draw a circle ten times the area of
 * one — area is what the eye compares, and a linear radius exaggerates a big
 * number badly enough to be misleading.
 */
export function bubbleRadius(count: number, most: number): number {
  if (count <= 0) return 0
  const scale = Math.sqrt(count) / Math.sqrt(Math.max(most, 1))
  // Capped low on purpose. India is 100 units wide here and Punjab, Chandigarh
  // and Delhi sit within ten of each other, so a bubble much bigger than this
  // stops being a mark on a map and becomes a blob over four states.
  return 1.9 + scale * 2.9
}
