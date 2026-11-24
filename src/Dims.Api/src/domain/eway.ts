/**
 * The e-way bill, as the one paper it is.
 *
 * It had three names. The docket looked for `EWAY_BILL`, which nothing ever
 * created; the desk's card uploaded `EWAY_BILL_COPY`; the dispatch gate
 * counted `EWAY_BILL_PART_B`. So a copy in the envelope still read as missing,
 * the paper that let the truck go was not the one the card offered, and on UAT
 * both legs of CASE-2026-0004 left with the number recorded bare, the docket
 * sent without the paper and the paper attached afterwards.
 *
 * Now there is one: the portal's bill with Part B filled in — the vehicle,
 * which is what a checkpoint stops a consignment for — recorded together with
 * its number, so neither exists without the other. `EWAY_BILL_COPY` is still
 * read wherever DIMS asks whether an e-way bill is on file, because papers were
 * filed under it before; nothing offers it any more.
 *
 * Pure (C-1). Mirrored in the SPA's `domain/eway.ts`.
 */

/** The paper recorded with the number, and the one the dispatch waits for. */
export const EWAY_PAPER = 'EWAY_BILL_PART_B'

/** What counts as an e-way bill in an envelope or on file: the paper, or a copy filed before it was one. */
export const EWAY_PAPERS: readonly string[] = [EWAY_PAPER, 'EWAY_BILL_COPY']

export function isEwayPaper(documentTypeCode: string): boolean {
  return EWAY_PAPERS.includes(documentTypeCode)
}

/** Twelve digits, as the portal issues them — the same shape the SPA's box takes. */
export function isEwayBillNumber(value: string): boolean {
  return /^\d{12}$/.test(value)
}
