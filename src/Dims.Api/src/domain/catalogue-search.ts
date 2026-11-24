/**
 * Where a search result belongs in the list.
 *
 * A catalogue number is an identity: type one and you mean that thing, not
 * everything whose description happens to contain the digits. The query always
 * matched it — the ordering threw it away. Twenty-five rows sorted by
 * description meant a number whose product sorts late came back below
 * twenty-five word matches, and Jorja, searching by the first column of his
 * own workbook, got a list without the row he wanted in it.
 *
 * Pure (C-1): rows in, rows out, no I/O. Ranked here rather than in SQL
 * because it is a rank over a couple of hundred rows and a raw query would be
 * a second place the catalogue can be searched from.
 */

/** Only what the rank reads. Anything with these two fields can be ranked. */
export interface Searchable {
  readonly catalogueNumber: string
  readonly description: string
}

/**
 * Exact number, then a number that starts with what was typed, then a number
 * that contains it, then the words.
 */
export function catalogueRank(row: Searchable, needle: string): number {
  const typed = needle.trim().toLowerCase()
  if (!typed) return 3
  const code = row.catalogueNumber.toLowerCase()
  if (code === typed) return 0
  if (code.startsWith(typed)) return 1
  if (code.includes(typed)) return 2
  return 3
}

/**
 * The same rows, with the ones the number identifies at the front.
 *
 * A stable sort, so two rows in the same band keep the order the database gave
 * them — which is alphabetical by description, and is the right answer for the
 * band nobody typed a number for.
 */
export function rankByCatalogueNumber<T extends Searchable>(rows: readonly T[], needle: string): T[] {
  const typed = needle.trim()
  if (!typed) return [...rows]
  return [...rows].sort((a, b) => catalogueRank(a, typed) - catalogueRank(b, typed))
}
