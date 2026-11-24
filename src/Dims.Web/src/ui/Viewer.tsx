/**
 * A paper, opened where you are standing.
 *
 * These used to open in a new tab, which loses the screen you were reading
 * them against: the reviewer checking a signature against the request had the
 * request in one tab and the signature in another, and no way to look at both.
 * Nine papers is nine tabs to close.
 *
 * The API serves an attachment inline with its real content type, and records
 * who opened it as it does — so what a person sees here is the same act the
 * audit trail sees, and the review's "opened" tick still comes from the
 * server rather than from a checkbox.
 *
 * What cannot be shown is said plainly, with the download beside it. A
 * spreadsheet has no honest preview in a browser and pretending otherwise
 * wastes a click.
 */

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { dims } from '../api/client'
import { noPreviewLine, previewOf, type Preview } from '../domain/papers'
import { Icon } from './Icon'
import { Eyebrow } from './Text'
import { LinkButton } from './Cta'
import { useFocusTrap, useRestoreFocus, isTopLayer } from './focus'
import { useLockScroll } from './lockScroll'

export interface Viewable {
  readonly id: string
  readonly label: string
  readonly fileName: string
  /** Where the bytes are, when they are not an attachment — a challan is a
   *  rendered snapshot, not a file somebody uploaded. */
  readonly url?: string | undefined
  /** Overrides what the file name implies. */
  readonly as?: Preview | undefined
  /**
   * Where Download goes when the bytes to keep are not the bytes shown: a
   * challan is shown as a page and kept as a PDF, named by the server.
   */
  readonly downloadUrl?: string | undefined
}

const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3, 4] as const
const FIT = 2

interface ViewerApi {
  /** Open a paper in place. */
  show(paper: Viewable): void
  close(): void
}

const Ctx = createContext<ViewerApi | null>(null)

export function ViewerProvider({ children }: { children: ReactNode }) {
  const [paper, setPaper] = useState<Viewable | null>(null)

  const api = useMemo<ViewerApi>(
    () => ({ show: (next: Viewable) => setPaper(next), close: () => setPaper(null) }),
    [],
  )

  return (
    <Ctx.Provider value={api}>
      {children}
      {paper ? <Panel paper={paper} onClose={() => setPaper(null)} /> : null}
    </Ctx.Provider>
  )
}

export function useViewer(): ViewerApi {
  const api = useContext(Ctx)
  if (!api) throw new Error('useViewer outside ViewerProvider')
  return api
}

function Panel({ paper, onClose }: { paper: Viewable; onClose: () => void }) {
  const [step, setStep] = useState(FIT)
  const [failed, setFailed] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const kind = paper.as ?? previewOf(paper.fileName)
  const url = paper.url ?? dims.attachmentUrl(paper.id)
  const zoom = ZOOMS[step] ?? 1

  // A new paper starts at its own size, not at the last one's magnification.
  useEffect(() => {
    setStep(FIT)
    setFailed(false)
  }, [paper.id])

  /**
   * Escape, and the iframe that used to swallow it.
   *
   * The listener was on `window`, and the moment a PDF took focus every key
   * went to the embedded document instead — so a paper opened with the mouse
   * could only be closed with the mouse. Focus now starts on Close, which is
   * in this document, and the trap keeps Tab here, so the keyboard has a way
   * out from the moment it opens. Clicking inside a PDF still hands the keys
   * to the browser's own viewer; that is the plugin's doing, and the backdrop
   * and the Close button are both still there.
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isTopLayer(box.current)) {
        event.stopPropagation()
        onClose()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [onClose])

  useLockScroll(true)
  useRestoreFocus()
  useFocusTrap(box)

  const shown = failed ? 'none' : kind

  return (
    /*
     * `over`, because a paper is almost always opened from inside a sheet —
     * press a stop on The route, then the paper it produced — and both sat on
     * `.backdrop` at the same z-index, so the viewer rendered *underneath* the
     * sheet that opened it. You could see the dark wash arrive and nothing
     * else.
     */
    <div className="backdrop over" onClick={onClose} role="presentation">
      <div
        className="viewer"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={paper.label}
        ref={box}
      >
        <div className="vhead">
          <span className="vname">
            <Eyebrow>{paper.label}</Eyebrow>
            <span className="fn mono">{paper.fileName}</span>
          </span>
          {shown === 'image' ? (
            <span className="vzoom">
              <button
                type="button"
                aria-label="Smaller"
                disabled={step === 0}
                onClick={() => setStep((one) => Math.max(0, one - 1))}
              >
                <Icon name="minus" size={15} />
              </button>
              <button type="button" className="pct" onClick={() => setStep(FIT)}>
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                aria-label="Bigger"
                disabled={step === ZOOMS.length - 1}
                onClick={() => setStep((one) => Math.min(ZOOMS.length - 1, one + 1))}
              >
                <Icon name="plus" size={15} />
              </button>
            </span>
          ) : null}
          <a className="pillbtn sm" href={paper.downloadUrl ?? url} download={paper.downloadUrl ? true : paper.fileName}>
            <Icon name="download" size={14} />
            Download
          </a>
          <LinkButton quiet onClick={onClose} autoFocus>
            Close
          </LinkButton>
        </div>

        <div className={`vbody${shown === 'image' ? ' pannable' : ''}`}>
          {shown === 'image' ? (
            <img
              src={url}
              alt={paper.label}
              style={{ width: `${zoom * 100}%` }}
              onError={() => setFailed(true)}
            />
          ) : shown === 'pdf' || shown === 'page' ? (
            <iframe src={url} title={paper.label} onError={() => setFailed(true)} />
          ) : (
            <div className="vnone">
              <Icon name="doc" size={26} />
              <p>{failed ? 'This file could not be opened.' : noPreviewLine(paper.fileName)}</p>
              <a className="pillbtn" href={paper.downloadUrl ?? url} download={paper.downloadUrl ? true : paper.fileName}>
                <Icon name="download" size={14} />
                Download it
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
