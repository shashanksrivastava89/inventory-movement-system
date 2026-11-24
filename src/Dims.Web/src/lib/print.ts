/**
 * Printing one thing on the page.
 *
 * The business prints from this system — the request review stands in for the
 * SCM-QR-011 form in their internal process, and the challan is printed and
 * forwarded to the warehouse because it travels with the box. So "print" has to
 * mean "print this document", not "print the application".
 *
 * The mechanics are deliberately blunt: a class on <body> switches on the print
 * stylesheet in chrome.css, which hides the shell and gives the marked element
 * the page. Blunt survives; a second layout maintained only for paper does not.
 */

/** Marks the element to print. Put it on the wrapper, not the page. */
export const PRINT_ME = { 'data-print-me': true } as const

/** Marks something to leave off the paper — a Print button, for instance. */
export const PRINT_HIDE = { 'data-print-hide': true } as const

/** Marks the chrome, so it disappears while printing. */
export const PRINT_SHELL = { 'data-print-shell': true } as const

/**
 * Prints the marked element.
 *
 * The class is removed on the `afterprint` event rather than immediately after
 * `window.print()` returns, because Safari and some Chrome builds return before
 * the dialogue closes and stripping the class early prints the wrong thing.
 * A timeout backs that up, since `afterprint` does not fire everywhere.
 */
export function printDocument(): void {
  const body = document.body
  body.classList.add('br-printing')

  const done = () => {
    body.classList.remove('br-printing')
    window.removeEventListener('afterprint', done)
  }

  window.addEventListener('afterprint', done)
  window.setTimeout(done, 60_000)
  window.print()
}
