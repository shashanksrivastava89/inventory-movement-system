/**
 * Starting a challan series where the paper stopped, as a screen asks it.
 *
 * The server decides (`domain/series-start.ts` in the API) and says what is
 * wrong with an ask in the same sentences as here: this copy exists so the
 * sheet can show the number as it is typed and grey its verb before anybody
 * presses it, and the two read the same rules. `series.test.ts` holds them
 * to the server's wording.
 */

import type { ChallanSeries } from '../api/client'

export interface SeriesForm {
  /** Typed, so held as the text in the box. */
  readonly startValue: string
  readonly prefix: string
  readonly sequenceWidth: string
}

/** How many digits the running number may take. The paper's own run uses four. */
export const WIDTHS = ['3', '4', '5', '6'] as const

const PREFIX = /^[A-Z0-9]+(?:\/[A-Z0-9]+)*$/

/** The form as the series stands: its prefix and width, and the number it would issue next. */
export function formOf(series: ChallanSeries): SeriesForm {
  return { startValue: String(series.nextValue), prefix: series.prefix, sequenceWidth: String(series.sequenceWidth) }
}

/** What is wrong with an ask, in the server's own words, each beside the field it is about. */
export function problemsOf(form: SeriesForm): { on: keyof SeriesForm; sentence: string }[] {
  const problems: { on: keyof SeriesForm; sentence: string }[] = []
  const value = Number(form.startValue)
  const width = Number(form.sequenceWidth)
  if (!form.startValue || !Number.isInteger(value) || value < 1) {
    problems.push({ on: 'startValue', sentence: 'The next number is a whole number, 1 or more.' })
  } else if (String(value).length > width) {
    problems.push({ on: 'startValue', sentence: `${value} needs at least ${String(value).length} digits.` })
  }
  if (!PREFIX.test(form.prefix)) {
    problems.push({ on: 'prefix', sentence: 'The prefix is capital letters and digits, with slashes between them.' })
  }
  return problems
}

/** The first thing wrong with an ask, or null. */
export function askProblem(form: SeriesForm): string | null {
  return problemsOf(form)[0]?.sentence ?? null
}

/** A financial year as people say it: FY2627 is 2026–27. */
export function yearWords(periodKey: string): string {
  const matched = /^FY(\d{2})(\d{2})$/.exec(periodKey)
  return matched ? `20${matched[1]}–${matched[2]}` : periodKey
}

/** The number as a challan would carry it: DEMO/RET/0103/26. */
export function numberFor(form: SeriesForm, yearSuffix: string | null): string {
  const sequence = form.startValue.padStart(Number(form.sequenceWidth) || 0, '0')
  return [form.prefix, sequence, ...(yearSuffix ? [yearSuffix] : [])].join('/')
}

/** Whether an ask changes anything about the series as it stands. */
export function changesNothing(form: SeriesForm, series: ChallanSeries): boolean {
  return (
    Number(form.startValue) === series.nextValue &&
    form.prefix === series.prefix &&
    Number(form.sequenceWidth) === series.sequenceWidth
  )
}

/** The ask as the API takes it. */
export function askOf(form: SeriesForm): { startValue: number; prefix: string; sequenceWidth: number } {
  return { startValue: Number(form.startValue), prefix: form.prefix, sequenceWidth: Number(form.sequenceWidth) }
}
