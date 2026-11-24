/**
 * What is still the holder's to do, once the instrument is on its way home.
 *
 * The requestor's page used to say "Coming back. Your part is done." directly
 * above a list of two papers that were theirs to attach and a de-installation
 * only they could record — the two things the return challan was blocked on.
 * Done and not done, in the same screenful.
 *
 * The sentence was not wrong by accident: nothing computed the answer, so it
 * said the reassuring thing. This computes it.
 */

import type { CaseSummary } from '../../api/client'

export interface StillOwed {
  /** Return papers the purpose requires that the case does not have. */
  readonly papers: readonly { documentTypeCode: string; label: string }[]
  /** The instrument was installed and nobody has recorded it coming out. */
  readonly deInstallation: boolean
  /** True when none of it is outstanding. */
  readonly nothing: boolean
}

export function stillOwedByHolder(one: CaseSummary | null | undefined): StillOwed {
  const papers = one?.returnDocumentsMissing ?? []

  /**
   * The newest forward leg that was installed is the one an engineer visited,
   * and its de-installation is recorded against it — not against the return
   * leg that is now the live one.
   */
  const held = [...(one?.legs ?? [])].reverse().find((leg) => leg.direction === 'FORWARD' && !!leg.installedAt)
  const deInstallation = !!held && !held.deInstalledAt

  return { papers, deInstallation, nothing: papers.length === 0 && !deInstallation }
}

/**
 * The outstanding work in a handful of words, for a sentence that has to stay
 * under a line.
 *
 * Returns null when nothing is owed, so a caller can say the reassuring thing
 * once it is actually true.
 */
export function owedInWords(owed: StillOwed): string | null {
  if (owed.nothing) return null

  const parts: string[] = []
  if (owed.papers.length === 1) parts.push('one paper')
  else if (owed.papers.length > 1) parts.push(`${owed.papers.length} papers`)
  if (owed.deInstallation) parts.push('the de-installation')

  return parts.join(' and ')
}
