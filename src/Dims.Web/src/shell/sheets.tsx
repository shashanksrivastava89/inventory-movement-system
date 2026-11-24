/**
 * The two sheets the chrome itself opens: who you are, and the nav on a phone.
 */

import { useEffect, useState } from 'react'
import { dims, type Switchable } from '../api/client'
import { navigate } from '../app/router'
import { HOME, type Persona } from '../app/routes'
import type { Session } from '../app/session'
import type { Counts } from '../app/store/counts'
import { matrixTags, PERSONA_WORDS, personaChoices, switchableText } from '../domain/people'
import { THEME_CHOICES, useTheme } from '../app/theme'
import { roleWord } from '../domain/users'
import type { SheetApi } from '../ui/Sheet'
import { Input } from '../ui/Form'
import { Icon } from '../ui/Icon'
import { PersonLine } from '../ui/Person'
import { TruckLoader } from '../ui/Truck'
import type { NavEntry } from './nav'

/**
 * Everyone, in one list.
 *
 * It was two: "The desks", a fixed cast of eleven under job titles, and
 * "Anybody else", the directory searched — and Jorja was in both, once as
 * "Sales Admin — Jorja Dornan" and once as himself. Sample Ordering's picker is
 * one flat list: everyone, searched by anything the row says, each saying what
 * they may do and where the approval matrix names them. A person who can look
 * through more than one set of screens is offered each beside their name; the
 * row itself takes the one their roles give them.
 *
 * A group mailbox is not in it: nobody signs in as one. Its members are, and
 * say which group they read.
 */
function Everyone({
  mine,
  wearing,
  onPick,
}: {
  mine: string | null
  wearing: Persona
  onPick: (choice: { email: string; persona: Persona | null }) => void
}) {
  const [query, setQuery] = useState('')
  const [people, setPeople] = useState<readonly Switchable[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    dims
      .everyone()
      .then((found) => alive && (setPeople(found), setFailed(false)))
      .catch(() => alive && setFailed(true))
    return () => {
      alive = false
    }
  }, [])

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const shown = (people ?? []).filter((person) => {
    const text = switchableText(person)
    return words.every((word) => text.includes(word))
  })
  // You first, so the list opens on where you are.
  const ordered = [...shown].sort((a, b) => Number(b.email === mine) - Number(a.email === mine))

  return (
    <>
      <div className="mt-16">
        <Input
          value={query}
          onChange={setQuery}
          placeholder="Name, address, role, or where the matrix names them"
          aria-label="Find a person"
        />
      </div>
      {failed || people ? (
        <div className="small muted mt-8" role="status">
          {failed ? 'The directory could not be reached.' : `${shown.length} ${shown.length === 1 ? 'person' : 'people'}`}
        </div>
      ) : (
        <div className="mt-8">
          <TruckLoader size="sm" label="Finding everyone." />
        </div>
      )}
      <div className="people-pick mt-8">
        {ordered.slice(0, 80).map((person) => {
          const choices = personaChoices(person.roles)
          const now = person.email === mine
          const tags = matrixTags(person.matrix)
          return (
            <div key={person.id} className={`pp-row${now ? ' on' : ''}`}>
              <button
                type="button"
                className="pp-main"
                aria-current={now ? 'true' : undefined}
                onClick={() => onPick({ email: person.email, persona: null })}
              >
                <PersonLine
                  person={person}
                  roles={person.roles}
                  note={
                    <>
                      {person.division ? `${person.division} · ` : ''}
                      {tags.length ? tags.join(' · ') : 'not on the approval matrix'}
                      {person.groups.length ? ` · reads ${person.groups.map((g) => g.displayName).join(', ')}` : ''}
                    </>
                  }
                  size="sm"
                />
              </button>
              {choices.length > 1 ? (
                <span className="pp-as" aria-label={`Look as ${person.displayName}`}>
                  {choices.map((persona) => (
                    <button
                      key={persona}
                      type="button"
                      className={`opt sm${now && wearing === persona ? ' on' : ''}`}
                      aria-pressed={now && wearing === persona}
                      onClick={() => onPick({ email: person.email, persona })}
                    >
                      {PERSONA_WORDS[persona]}
                    </button>
                  ))}
                </span>
              ) : null}
            </div>
          )
        })}
        {people && !shown.length ? <div className="empty">Nobody by that.</div> : null}
        {shown.length > 80 ? <div className="small muted mt-8">Type more to narrow the other {shown.length - 80}.</div> : null}
      </div>
    </>
  )
}

type Choice = { email: string; persona: Persona | null }

/** How this person likes to read: the system's choice, or theirs. Kept in this browser. */
function Appearance() {
  const theme = useTheme()
  return (
    <div className="appearance mt-16">
      <div className="sect">Appearance</div>
      <div className="tog" role="group" aria-label="Appearance">
        {THEME_CHOICES.map((one) => (
          <button
            key={one.value}
            type="button"
            className={theme.choice === one.value ? 'on' : ''}
            aria-pressed={theme.choice === one.value}
            onClick={() => theme.set(one.value)}
          >
            {one.label}
          </button>
        ))}
      </div>
      {theme.choice === 'system' ? (
        <div className="small muted mt-6">Following this computer: {theme.shown} at the moment.</div>
      ) : null}
    </div>
  )
}

export async function openWhoSheet(sheet: SheetApi, session: Session): Promise<void> {
  const me = session.me
  const groups = me?.groups ?? []
  const chosen = await sheet.open<Choice>({
    eyebrow: 'Signed in',
    title: me?.displayName ?? 'Not signed in',
    ...(me?.email ? { sub: me.email } : {}),
    wide: session.openAccess,
    body: (ctl) => (
      <>
        <div className="chips">
          {(me?.roles ?? []).map((role) => (
            <span key={role} className="tag grey pad">
              {roleWord(role)}
            </span>
          ))}
        </div>
        {groups.length ? (
          <div className="small muted mt-8">
            Reads {groups.map((group) => `${group.displayName} (${group.email})`).join(', ')}, and acts for it.
          </div>
        ) : null}
        <Appearance />
        {session.openAccess ? (
          <Everyone mine={me?.email ?? null} wearing={session.persona} onPick={(choice) => ctl.done(choice)} />
        ) : null}
      </>
    ),
    actions: [{ label: 'Close', value: null, tone: 'sec' }],
  })

  if (!chosen) return
  if (chosen.persona) {
    session.switchPersona(chosen.persona, chosen.email)
    navigate(HOME[chosen.persona])
    return
  }
  // Their roles decide: they bring their own screens.
  session.becomePerson(chosen.email)
  navigate('/')
}

export async function openMenuSheet(
  sheet: SheetApi,
  entries: readonly NavEntry[],
  counts: Counts,
  persona: Persona,
): Promise<void> {
  const href = await sheet.open<string>({
    title: 'Go to',
    body: (ctl) => (
      <div className="menu-list">
        {entries.map((entry) => {
          const count = entry.count ? counts[entry.count] : null
          return (
            <button key={entry.href} type="button" className="menu-row" onClick={() => ctl.done(entry.href)}>
              <span className={`menu-glyph ${entry.hue}`} aria-hidden="true">
                <Icon name={entry.icon} size={15} />
              </span>
              <span className="menu-label">{entry.label}</span>
              {count ? <span className="tag yellow pad">{count}</span> : null}
            </button>
          )
        })}
      </div>
    ),
    actions: [{ label: 'Close', value: null, tone: 'sec' }],
  })
  navigate(href ?? HOME[persona])
}
