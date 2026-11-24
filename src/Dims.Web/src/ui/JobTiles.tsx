/**
 * Tiles over a list (28-Sep-2026): a count, the word it counts, a label and a
 * sentence, one of them pressed.
 *
 * On the desk's Active requests they are tabs -- one is always open, and All
 * is one of them. On the requester's home they are filters -- pressed again,
 * the list shows everything. Either way the pressed tile wears the navy ring,
 * and the count wears the colour of what it counts: yellow for your next
 * steps, red for waits gone too long, grey for everything.
 */

import type { ReactNode } from 'react'
import { TONE_NAME, type Tone } from '../domain/stage'

export interface JobTile {
  readonly key: string
  readonly count: ReactNode
  /** What the count counts: "to review". Left out where the label says it. */
  readonly unit?: string | undefined
  readonly label: string
  readonly sentence: string
  readonly tone: Tone
}

export function JobTiles({
  tiles,
  active,
  onPick,
  label,
}: {
  tiles: readonly JobTile[]
  active: string | null
  onPick: (key: string) => void
  /** What the tiles are, for a screen reader: "Active requests, by stage". */
  label: string
}) {
  return (
    <div className={`jobtiles n${tiles.length}`} role="group" aria-label={label}>
      {tiles.map((tile) => {
        const on = active === tile.key
        return (
          <button
            key={tile.key}
            type="button"
            className={`jobtile${on ? ' on' : ''}`}
            aria-pressed={on}
            aria-label={`${tile.label}, ${typeof tile.count === 'number' ? tile.count : ''}${tile.unit ? ` ${tile.unit}` : ''}`.trim()}
            onClick={() => onPick(tile.key)}
          >
            <span className="jt-n">
              <span className={`jt-count ${TONE_NAME[tile.tone]}`}>{tile.count}</span>
              {tile.unit ? <span className="jt-unit">{tile.unit}</span> : null}
            </span>
            <span className="jt-label">{tile.label}</span>
            <span className="jt-sentence">{tile.sentence}</span>
          </button>
        )
      })}
    </div>
  )
}
