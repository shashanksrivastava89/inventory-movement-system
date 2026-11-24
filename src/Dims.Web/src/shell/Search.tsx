/**
 * One box for every reference a person might have on a piece of paper in front
 * of them: a challan number, a serial, a case reference, a customer.
 *
 * Where a hit opens depends on who is asking — the movement Sales Admin
 * resolves at the desk is the same movement the requestor sees as "on its way
 * back" — so `landingForHit` decides, and the panel only lists what this
 * person can actually open.
 *
 * ## A combobox, and why it has to say so
 *
 * A text box with a panel of results under it is a combobox, and a combobox
 * that does not announce itself is a box a screen-reader user types into and
 * never learns has answered. The arrow keys were dead too, so the only way to
 * reach the first hit was to Tab past the bell and the account button — or to
 * use the mouse. This one says what it is, moves with the arrows, opens with
 * Enter, and closes with Escape taking the typed text with it.
 */

import { useEffect, useId, useRef, useState } from 'react'
import { dims, type SearchHit, type SearchResult } from '../api/client'
import { landingForHit } from '../app/legacy'
import { KEYS } from '../app/store/keys'
import { useSearchResource } from '../app/store/search'
import { Link, navigate } from '../app/router'
import type { Persona } from '../app/routes'
import { useSession } from '../app/session'
import { Icon } from '../ui/Icon'

const GROUPS: readonly { kind: SearchHit['kind']; label: string }[] = [
  { kind: 'challan', label: 'Challans' },
  { kind: 'request', label: 'Requests' },
  { kind: 'case', label: 'Cases' },
  { kind: 'unit', label: 'Inventory' },
  { kind: 'customer', label: 'Customers' },
]

/** The hits in the order they are drawn, which is the order the arrows walk. */
function inOrder(result: SearchResult | null): SearchHit[] {
  const hits = result?.hits ?? []
  return GROUPS.flatMap((group) => hits.filter((hit) => hit.kind === group.kind))
}

export function Search() {
  const session = useSession()
  const persona = session.persona as Persona
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(-1)
  const box = useRef<HTMLDivElement>(null)
  const listId = useId()
  const optionId = (index: number) => `${listId}-${index}`

  const found = useSearchResource<SearchResult>(text, {
    key: (term) => KEYS.search(term),
    fetch: (term) => dims.search(term),
    debounceMs: 220,
  })

  const hits = inOrder(found.data ?? null)
  const showing = open && found.term.length >= 2

  // A hit list that has changed underneath the cursor has no cursor.
  useEffect(() => {
    setAt(-1)
  }, [found.term])

  useEffect(() => {
    const away = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [])

  const leave = () => {
    setOpen(false)
    setAt(-1)
  }

  const go = (hit: SearchHit) => {
    setText('')
    leave()
    navigate(landingForHit(hit, persona))
  }

  const onKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      // The text goes with the panel: leaving somebody's half-typed challan
      // number in a box they have finished with is how the next search starts
      // with eleven characters of the last one.
      setText('')
      leave()
      return
    }
    if (!showing || hits.length === 0) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setAt((now) => (now + step + hits.length) % hits.length)
      return
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      setAt(event.key === 'Home' ? 0 : hits.length - 1)
      return
    }
    if (event.key === 'Enter') {
      const hit = hits[at]
      if (!hit) return
      event.preventDefault()
      go(hit)
    }
  }

  return (
    <div className="srch" ref={box}>
      <input
        value={text}
        role="combobox"
        aria-expanded={showing}
        aria-controls={listId}
        aria-autocomplete="list"
        {...(at >= 0 ? { 'aria-activedescendant': optionId(at) } : {})}
        onChange={(event) => {
          setText(event.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKey}
        placeholder="Search a challan, serial, customer or person"
        aria-label="Search"
      />
      <span className="mag">
        <Icon name="search" size={14} />
      </span>

      {showing ? (
        <div className="res" id={listId} role="listbox" aria-label="What matches">
          {hits.length === 0 ? (
            <div className="empty">
              {found.loading ? 'Looking.' : `Nothing matches “${found.term}”.`}
            </div>
          ) : (
            GROUPS.map((group) => {
              const mine = hits.filter((hit) => hit.kind === group.kind)
              if (!mine.length) return null
              return (
                <div key={group.kind} role="group" aria-label={group.label}>
                  <div className="sect" style={{ padding: '12px 18px 4px' }}>
                    {group.label}
                  </div>
                  {mine.map((hit) => {
                    const index = hits.indexOf(hit)
                    return (
                      <Link
                        key={`${hit.kind}:${hit.id}`}
                        id={optionId(index)}
                        role="option"
                        aria-selected={index === at}
                        href={landingForHit(hit, persona)}
                        className={index === at ? 'lrow on' : 'lrow'}
                        style={{ gridTemplateColumns: 'minmax(0, 1fr) auto', padding: '12px 18px' }}
                        onMouseEnter={() => setAt(index)}
                        onClick={() => {
                          setText('')
                          leave()
                        }}
                      >
                        <span style={{ minWidth: 0 }}>
                          <span className="ttl">{hit.label}</span>
                          <span className="id">{hit.detail}</span>
                        </span>
                        <span className="small muted">{hit.matchedOn}</span>
                      </Link>
                    )
                  })}
                </div>
              )
            })
          )}
        </div>
      ) : null}
    </div>
  )
}

export { navigate }
