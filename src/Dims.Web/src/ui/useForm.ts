/**
 * A form that judges itself as it is typed.
 *
 * Validation used to happen when the verb was pressed: the server refused, a
 * toast said why, and the person was then left to work out which field it
 * meant and scroll back to it. So the rule is that a form answers on every
 * keystroke — the sentence sits beside the field it is about, and the verb is
 * greyed with the first thing standing in the way rather than waiting until it
 * is pressed to say no. It is the same rule the pages already follow for the
 * server's refusals, applied to the ones we can see coming.
 *
 * Two smaller things fall out of it. A field says nothing until it has been
 * touched, because a form that opens covered in red is shouting at somebody
 * who has not done anything yet; the verb's reason is shown from the start,
 * because that one is about the form as a whole. And the body seeds the sheet
 * on mount: a form that only spoke when edited left the sheet holding nothing,
 * so pressing the verb on a prefilled form submitted `undefined` and looked
 * for all the world like a button that did not work.
 */

import { useEffect, useState } from 'react'
import type { SheetCtl } from './Sheet'

export interface Rule<T> {
  /** The field the sentence belongs beside. */
  readonly on: keyof T & string
  /** The sentence when it is wrong, null when it is not. */
  readonly when: (values: T) => string | null
}

export interface FormState<T> {
  readonly values: T
  /** Change some fields; marks them touched, and tells the sheet. */
  set(patch: Partial<T>): void
  /** What to draw beside a field, once that field has been touched. */
  msg(field: keyof T & string): string | null
  /** The first thing standing in the way, for the verb it stands in front of. */
  readonly reason: string | null
  readonly ready: boolean
}

export function useForm<T extends object>(
  initial: T,
  rules: readonly Rule<T>[] = [],
  ctl?: SheetCtl<T> | undefined,
): FormState<T> {
  const [values, setValues] = useState<T>(initial)
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set<string>())

  let reason: string | null = null
  for (const rule of rules) {
    const said = rule.when(values)
    if (said) {
      reason = said
      break
    }
  }

  // The sheet holds the answer and greys its own verb, so both are pushed
  // rather than polled. Seeding happens here too, on the first run.
  useEffect(() => {
    ctl?.set(values)
  }, [ctl, values])
  useEffect(() => {
    ctl?.block(reason)
  }, [ctl, reason])

  return {
    values,
    ready: reason === null,
    reason,
    set: (patch: Partial<T>) => {
      setValues((current) => ({ ...current, ...patch }))
      setTouched((current) => {
        const next = new Set(current)
        for (const key of Object.keys(patch)) next.add(key)
        return next
      })
    },
    msg: (field) => {
      if (!touched.has(field)) return null
      for (const rule of rules) {
        if (rule.on !== field) continue
        const said = rule.when(values)
        if (said) return said
      }
      return null
    },
  }
}

/** The rule nearly every field has: it cannot be empty. */
export function required<T extends object>(on: keyof T & string, sentence: string): Rule<T> {
  return { on, when: (values) => (String(values[on] ?? '').trim() ? null : sentence) }
}
