/**
 * Who a docket goes to, typed.
 *
 * DIMS composes the To and Cc from whoever stands next to the box, and is
 * sometimes wrong about who that is — the docket for a pickup Murugan was
 * handling had to reach Murugan, who is not at Acme. So the boxes take any
 * address, say which are outside Acme, and refuse only what is not an
 * address at all. The API's `DocketDto` holds the same line: at most ten on
 * each, To never empty, and `addressDocket` there keeps each one once.
 */

export const MAX_RECIPIENTS = 10

const EMAIL = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/

/** Whatever somebody typed or pasted — commas, semicolons, spaces — as addresses, once each. */
export function parseAddresses(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,;]+/)
        .map((one) => one.trim().toLowerCase())
        .filter(Boolean),
    ),
  ]
}

/** What is wrong with a line of addresses, in the words the field shows; null when nothing is. */
export function addressProblem(addresses: readonly string[], required: boolean): string | null {
  if (required && !addresses.length) return 'The docket has to go to somebody.'
  const bad = addresses.find((one) => !EMAIL.test(one))
  if (bad) return `${bad} is not an email address.`
  if (addresses.length > MAX_RECIPIENTS) return `At most ${MAX_RECIPIENTS} addresses on one line.`
  return null
}

/** The addresses that leave Acme, so the sender sees them before the papers go. */
export function outsideAcme(addresses: readonly string[]): string[] {
  return addresses.filter((one) => !one.endsWith('@example.com'))
}
