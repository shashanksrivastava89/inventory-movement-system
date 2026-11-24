/**
 * The bell.
 *
 * Everything DIMS has to say arrives here as well as by mail, which matters
 * for one blunt reason: no mail transport exists in this environment yet.
 * Until it does, this is the only channel that reaches a person.
 *
 * A notice names an entity, never a screen, because the right screen depends
 * on the reader: the movement Sales Admin resolves at the desk is the one the
 * requestor sees as "on its way back". `landingForNotification` decides.
 */

import { useEffect, useRef, useState } from 'react'
import { dims, type Notification } from '../api/client'
import { landingForNotification } from '../app/legacy'
import { Link } from '../app/router'
import type { Persona } from '../app/routes'
import { useSession } from '../app/session'
import { noticeSections, type NoticeGroup } from '../domain/notices'
import { relativeTime } from '../lib/format'
import { Icon } from '../ui/Icon'

/** Often enough to feel live, rarely enough to ignore. */
const POLL_MS = 30_000

export function Bell() {
  const session = useSession()
  const persona = session.persona as Persona
  const [feed, setFeed] = useState<{ unread: number; needsYou: number; rows: readonly Notification[] }>({
    unread: 0,
    needsYou: 0,
    rows: [],
  })
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    let alive = true
    const load = () => {
      void dims
        .notifications('all')
        .then((next) => {
          if (alive) setFeed({ unread: next.unread, needsYou: next.needsYou, rows: next.rows })
        })
        .catch(() => undefined)
    }
    load()
    const timer = setInterval(load, POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [session.actingAs])

  /**
   * Escape closes it, and focus goes back to the bell.
   *
   * A panel that only a mouse can dismiss is a trap for anybody working from
   * the keyboard: tab into it, and the way out is to tab through every notice.
   * Returning focus matters as much as closing — dismissing something should
   * put you back where you were, not at the top of the page.
   */
  useEffect(() => {
    if (!open) return

    const away = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }

    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  const read = (one: Notification) => {
    setOpen(false)
    if (one.readAt) return
    setFeed((current) => ({
      unread: Math.max(0, current.unread - 1),
      needsYou: Math.max(0, current.needsYou - (one.needsYou ? 1 : 0)),
      rows: current.rows.map((row) => (row.id === one.id ? { ...row, readAt: new Date().toISOString() } : row)),
    }))
    void dims.markNotificationRead(one.id).catch(() => undefined)
  }

  const readAll = () => {
    setFeed((current) => ({
      unread: 0,
      needsYou: 0,
      rows: current.rows.map((row) => ({ ...row, readAt: row.readAt ?? new Date().toISOString() })),
    }))
    void dims.markAllNotificationsRead().catch(() => undefined)
  }

  /**
   * Work first, one row per thing.
   *
   * Twelve rows newest-first, work and news alike, three of them about the
   * same booking. See `domain/notices.ts`.
   */
  const sections = noticeSections(feed.rows)

  const row = (group: NoticeGroup) => (
    <Link
      key={group.row.id}
      href={landingForNotification(group.row, persona)}
      className={`lrow notice${group.row.readAt ? '' : ' unread'}`}
      onClick={() => read(group.row)}
    >
      <span>
        <span className="ttl">{group.row.title}</span>
        <span className="id">{group.row.body}</span>
        <span className="id">
          {relativeTime(group.row.createdAt)}
          {group.also ? ` · ${group.also} more about this` : ''}
        </span>
      </span>
    </Link>
  )

  return (
    <div className="bellbox" ref={box}>
      <button
        ref={button}
        type="button"
        className="ico"
        aria-label={feed.needsYou ? `Notices, ${feed.needsYou} need you` : 'Notices'}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <Icon name="bell" size={17} />
        {/*
          * What needs you, not what has ever been said to you.
          *
          * This counted every unread notice and showed 743 in yellow over the
          * bell. Eleven of them were somebody's next move. A badge that large
          * is a badge nobody reads, and the panel below still says how many
          * there are in total.
          */}
        {feed.needsYou ? <span className="n">{feed.needsYou}</span> : null}
      </button>

      {open ? (
        <div className="res notices">
          <div className="sect notice-head">
            <span>Notices</span>
            {feed.unread ? (
              <button type="button" className="linkbtn" onClick={readAll}>
                Mark all read
              </button>
            ) : null}
          </div>
          {!sections.needsYou.length && !sections.rest.length ? (
            <div className="empty">Nothing yet.</div>
          ) : (
            <>
              {sections.needsYou.length ? (
                <>
                  <div className="sect notice-sect">Needs you</div>
                  {sections.needsYou.map(row)}
                </>
              ) : null}
              {sections.rest.length ? (
                <>
                  <div className="sect notice-sect">What happened</div>
                  {sections.rest.map(row)}
                </>
              ) : null}
              {sections.more ? (
                <div className="empty">{sections.more} more, older.</div>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}
