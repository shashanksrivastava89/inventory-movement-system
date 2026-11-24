/**
 * A person, drawn the same way wherever DIMS names one.
 *
 * Jorja: "ensure users are consistently shown across the app — in User
 * Management, the Approval Matrix, with RBAC". Three screens drew people three
 * ways — a bold name over a grey address, a row of grey tags, a plain name in
 * a cell — so the same colleague looked like three different kinds of thing.
 *
 * Sample Ordering's pieces, put together once: initials in a green-tint circle,
 * the name, the address under it in mono, and what they may do as unfilled
 * facts. A group mailbox wears a group glyph instead of initials and says how
 * many read it, because "Sales Admin India" is not somebody you can ring.
 */

import type { ReactNode } from 'react'
import { roleWord } from '../domain/users'
import { Icon } from './Icon'

export interface PersonLike {
  readonly displayName: string
  readonly email?: string | null | undefined
  readonly isGroup?: boolean | undefined
  readonly isActive?: boolean | undefined
}

/** "Jorja Dornan" is AG; "Sales Admin India" is SI; one word is its first two letters. */
export function initials(name: string): string {
  const parts = name.trim().split(/[\s._-]+/).filter(Boolean)
  if (!parts.length) return '?'
  if (parts.length === 1) return (parts[0] ?? '').slice(0, 2).toUpperCase()
  return `${parts[0]?.[0] ?? ''}${parts[parts.length - 1]?.[0] ?? ''}`.toUpperCase()
}

export function PersonAvatar({ person, size = 'md' }: { person: PersonLike; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span className={`pav ${size}${person.isGroup ? ' group' : ''}`} aria-hidden="true">
      {person.isGroup ? <Icon name="users" size={size === 'sm' ? 11 : 14} /> : initials(person.displayName)}
    </span>
  )
}

/**
 * The whole line: who, their address, and what they may do.
 *
 * `roles` are role keys, drawn in the business's words; `inherited` are the
 * ones a group mailbox gives them, said with the group's name so nobody
 * hunts for a role that was never granted to the person.
 */
export function PersonLine({
  person,
  roles = [],
  inherited = [],
  note,
  aside,
  size = 'md',
}: {
  person: PersonLike
  roles?: readonly string[] | undefined
  inherited?: readonly { readonly role: string; readonly via: string }[] | undefined
  /** One more fact, under the address: "3 members", "not on the matrix". */
  note?: ReactNode
  aside?: ReactNode
  size?: 'sm' | 'md'
}) {
  const off = person.isActive === false
  return (
    <span className={`person ${size}${off ? ' off' : ''}`}>
      <PersonAvatar person={person} size={size === 'sm' ? 'sm' : 'md'} />
      <span className="p-body">
        <span className="p-name">
          {person.displayName}
          {person.isGroup ? <span className="tag pad p-kind">Group mailbox</span> : null}
          {off ? <span className="tag pad p-kind">Switched off</span> : null}
        </span>
        {person.email ? <span className="p-mail">{person.email}</span> : null}
        {note ? <span className="p-note">{note}</span> : null}
        {roles.length || inherited.length ? (
          <span className="p-roles">
            {roles.map((role) => (
              <span key={role} className="tag pad">
                {roleWord(role)}
              </span>
            ))}
            {inherited.map((one) => (
              <span key={`${one.role}:${one.via}`} className="tag pad p-via">
                {roleWord(one.role)} · via {one.via}
              </span>
            ))}
          </span>
        ) : null}
      </span>
      {aside ? <span className="p-aside">{aside}</span> : null}
    </span>
  )
}

/**
 * A name in a cell: the avatar and the name, the address beneath it small.
 * What the approval matrix draws in each of its people columns.
 */
export function PersonName({ person, empty = '— none —' }: { person: PersonLike | null; empty?: string }) {
  if (!person) return <span className="pcell none">{empty}</span>
  const off = person.isActive === false
  return (
    <span className={`pcell${off ? ' off' : ''}`}>
      <PersonAvatar person={person} size="sm" />
      <span className="pc-body">
        <span className="pc-name">{person.displayName}</span>
        {off ? <span className="pc-mail">no longer has access</span> : null}
        {!off && person.email ? <span className="pc-mail">{person.email}</span> : null}
      </span>
    </span>
  )
}
