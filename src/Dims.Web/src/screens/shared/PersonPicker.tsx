/**
 * Naming a colleague, in the one place that does it well.
 *
 * Three screens ask "which person", and all three asked differently. The
 * wizard's first step searched the directory and drew the answers as link
 * rows, chevron and all, so a selection looked like a way through to
 * somebody's page. The onward move offered a native `<select>` holding
 * fifty-five names in directory order, which is a list you scroll rather than
 * a question you answer — and it loaded the whole directory to do it. The
 * review named the approver and could not change them.
 *
 * All three want the same three moments: search, choose, and see who you
 * chose with a way to change your mind. That is what this is, and it is built
 * on `Pick` rather than `Row` because choosing a person is a selection and
 * not a journey to their profile.
 */

import { useState } from 'react'
import { dims } from '../../api/client'
import { KEYS } from '../../app/store/keys'
import { useSearchResource } from '../../app/store/search'
import { Field, Icon, Input, LinkButton, Pick, PickList } from '../../ui'

export interface Person {
  readonly id: string
  readonly displayName: string
  readonly email: string
  readonly division: 'LSG' | 'CDG' | null
}

export function PersonPicker({
  label,
  chosen,
  chosenNote,
  onPick,
  onClear,
}: {
  label: string
  chosen: { readonly id: string; readonly name: string; readonly sub?: string | undefined } | null
  /** The consequence of this choice, shown under the person once there is one. */
  chosenNote?: string | undefined
  onPick: (person: Person) => void
  /** Absent means the choice cannot be undone here — the card shows no way out. */
  onClear?: (() => void) | undefined
}) {
  const [query, setQuery] = useState('')
  const people = useSearchResource(query, { key: KEYS.people, fetch: dims.people })

  if (chosen) {
    return (
      <Field label={label}>
        <div className="chose">
          <Icon name="user" size={15} />
          <span className="chose-body">
            <span className="chose-name">{chosen.name}</span>
            {chosen.sub ? <span className="chose-line">{chosen.sub}</span> : null}
            {chosenNote ? <span className="chose-why">{chosenNote}</span> : null}
          </span>
          {onClear ? (
            <LinkButton
              onClick={() => {
                setQuery('')
                onClear()
              }}
            >
              Somebody else
            </LinkButton>
          ) : null}
        </div>
      </Field>
    )
  }

  return (
    <Field label={label}>
      <Input value={query} onChange={setQuery} placeholder="Name or Acme address" />
      {/* Nothing until there is something to show: an empty list under an
          empty box is a screen saying "no" to a question nobody asked. */}
      {people.term ? (
        <PickList one cap empty={people.loading || people.settling ? 'Looking.' : 'Nobody matches.'}>
          {(people.data ?? []).slice(0, 8).map((person) => (
            <Pick
              one
              key={person.id}
              chosen={false}
              onToggle={() => onPick(person)}
              name={`${person.displayName}. ${person.email}`}
              title={person.displayName}
              facts={person.email}
              stat={person.division ?? ''}
            />
          ))}
        </PickList>
      ) : null}
    </Field>
  )
}
