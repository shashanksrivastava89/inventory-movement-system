/**
 * The e-way bill, as the one paper it is.
 *
 * Mirrors `src/Dims.Api/src/domain/eway.ts`, the authority: one paper — the
 * portal's bill with Part B — recorded with its number, and a copy filed
 * before it was one paper still counting as the bill. `desk.test.ts` reads that
 * file and fails if the two part company.
 */

export const EWAY_PAPER = 'EWAY_BILL_PART_B'

export const EWAY_PAPERS: readonly string[] = [EWAY_PAPER, 'EWAY_BILL_COPY']

export function isEwayPaper(documentTypeCode: string): boolean {
  return EWAY_PAPERS.includes(documentTypeCode)
}
