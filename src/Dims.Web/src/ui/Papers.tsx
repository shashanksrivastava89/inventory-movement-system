/**
 * Papers you can actually open.
 *
 * A paper here opens in place rather than in a tab -- see ui/Viewer.tsx for
 * why. The server still records who opened which document, because the viewer
 * fetches the same URL the tab did, and the size is on the row because "3 KB"
 * and "4.2 MB" are the difference between a scan and a signature page.
 *
 * A paper that has not arrived is a row too, with the button that would fix
 * it. That is what turns "waiting on one paper" from a sentence somebody reads
 * into a thing they can press.
 */

import { useRef, useState, type ReactNode } from 'react'
import { type CaseDocument, type RequestAttachment } from '../api/client'
import { ACCEPTED_UPLOADS } from '../lib/uploads'
import { formatDate } from '../lib/format'
import { Icon } from './Icon'
import { Cta, PillButton } from './Cta'
import { EmptyState } from './Text'
import { useViewer } from './Viewer'
import { isSealed, sentLine, type SentPaper } from '../domain/papers'

export type Paper = RequestAttachment | CaseDocument

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function cameWith(paper: Paper): string | null {
  return 'arrivedWith' in paper ? paper.arrivedWith : null
}

export function PaperRow({
  paper,
  right,
  onOpen,
}: {
  paper: Paper
  right?: ReactNode | undefined
  /** Called when the link is followed — reading a paper is an act. */
  onOpen?: (() => void) | undefined
}) {
  const where = cameWith(paper)
  const viewer = useViewer()
  return (
    <div className="doc">
      <span className="tick ok">
        <Icon name="doc" size={14} />
      </span>
      <span className="meta">
        <span className="name">{paper.label}</span>
        <span className="desc">
          <button
            type="button"
            className="linkbtn"
            onClick={() => {
              onOpen?.()
              viewer.show(paper)
            }}
          >
            {paper.fileName} <Icon name="expand" size={11} />
          </button>{' '}
          {size(paper.sizeBytes)} · {formatDate(paper.uploadedAt)}
          {where ? ` · ${where}` : ''}
        </span>
      </span>
      {right}
    </div>
  )
}

export function Papers({
  papers,
  empty,
  right,
  onOpen,
}: {
  papers: readonly Paper[]
  empty: string
  right?: ((paper: Paper) => ReactNode) | undefined
  onOpen?: ((paper: Paper) => void) | undefined
}) {
  if (!papers.length) return <EmptyState>{empty}</EmptyState>
  return (
    <>
      {papers.map((paper) => (
        <PaperRow
          key={paper.id}
          paper={paper}
          right={right?.(paper)}
          {...(onOpen ? { onOpen: () => onOpen(paper) } : {})}
        />
      ))}
    </>
  )
}

/** The papers that are not here yet, each with the button that ends the wait. */
export function MissingPapers({
  missing,
  onAttach,
  busy,
}: {
  missing: readonly { documentTypeCode: string; label: string }[]
  onAttach: (documentTypeCode: string, file: File) => void
  busy?: string | null | undefined
}) {
  return (
    <>
      {missing.map((paper) => (
        <div className="paper missing" key={paper.documentTypeCode}>
          <span className="tick todo">
            <Icon name="clock" size={14} />
          </span>
          <span className="nm">{paper.label}</span>
          <AttachButton
            busy={busy === paper.documentTypeCode}
            onFile={(file) => onAttach(paper.documentTypeCode, file)}
          >
            Attach it
          </AttachButton>
        </div>
      ))}
    </>
  )
}

export function AttachButton({
  accept = ACCEPTED_UPLOADS,
  onFile,
  busy,
  big,
  children,
}: {
  accept?: string | undefined
  onFile: (file: File) => void
  busy?: boolean | undefined
  /** When attaching is the thing the page is for. */
  big?: boolean | undefined
  children: ReactNode
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={accept}
        style={{ display: 'none' }}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) onFile(file)
        }}
      />
      {big ? (
        <Cta busy={busy} onClick={() => input.current?.click()}>
          {children}
        </Cta>
      ) : (
        <PillButton size="sm" busy={busy} onClick={() => input.current?.click()}>
          {children}
        </PillButton>
      )}
    </>
  )
}

/**
 * Somewhere to put a paper, rather than a button that mentions one.
 *
 * These were a row of outline pills at the foot of the list — the same weight
 * as "Clear" and "Show", for the act the whole panel exists to make possible.
 * A card says where the paper goes, and because it looks like a place you can
 * drop onto, it takes a drop.
 *
 * A card also keeps what it was given. Attaching used to move the file into a
 * list further down the page, which left the card looking as empty as before
 * and the paper somewhere the person was not looking; now the card is the
 * paper's home, and it says so by turning into it.
 *
 * One card is never empty: the challan. DIMS draws it, it always travels, and
 * it cannot be replaced — so it is shown as a paper that is already there
 * rather than as a button somebody has to remember to press.
 */

export interface CardSpec {
  readonly code: string
  readonly title: string
  /** Has to be here before it can go: a red asterisk, and "Still needed" while it is not. */
  readonly required?: boolean | undefined
  /** Here already, so the card shows it instead of asking for it. */
  readonly paper?: Paper | null | undefined
  /** Drawn by DIMS: openable, never replaceable. */
  readonly drawn?: Drawn | null | undefined
}

export function AttachCards({
  cards,
  onAttach,
  onRemove,
  locked,
  busy,
  accept = ACCEPTED_UPLOADS,
}: {
  cards: readonly CardSpec[]
  onAttach: (documentTypeCode: string, file: File) => void
  onRemove?: ((paper: Paper) => void) | undefined
  /**
   * A docket has gone for this movement.
   *
   * It no longer decides what a card says: that comes off each paper's own
   * manifest entry, because a paper attached after the envelope went was
   * wearing "Sent with the docket" and it had not been in it. This only says
   * whether there is an envelope to have missed.
   */
  locked?: boolean | undefined
  busy?: string | null | undefined
  accept?: string | undefined
}) {
  return (
    <div className="drops">
      {cards.map((card) =>
        card.drawn ? (
          <DrawnCard key={card.code} title={card.title} drawn={card.drawn} />
        ) : card.paper ? (
          <HeldCard
            key={card.code}
            title={card.title}
            required={card.required}
            paper={card.paper}
            busy={busy === card.code || busy === `rm:${card.paper.id}`}
            accept={accept}
            docketHasGone={Boolean(locked)}
            onFile={(file) => onAttach(card.code, file)}
            {...(onRemove ? { onRemove } : {})}
          />
        ) : (
          <AttachCard
            key={card.code}
            title={card.title}
            required={card.required}
            accept={accept}
            busy={busy === card.code}
            onFile={(file) => onAttach(card.code, file)}
          />
        ),
      )}
    </div>
  )
}

/** The card once it holds something: the file itself, and the two ways out. */
function HeldCard({
  title,
  required,
  paper,
  busy,
  accept,
  docketHasGone,
  onFile,
  onRemove,
}: {
  title: string
  required?: boolean | undefined
  paper: Paper
  busy: boolean
  accept: string
  docketHasGone: boolean
  onFile: (file: File) => void
  onRemove?: ((paper: Paper) => void) | undefined
}) {
  const input = useRef<HTMLInputElement>(null)
  const viewer = useViewer()
  const sent = 'sentInDocketAt' in paper ? (paper as Paper & SentPaper) : null
  const sealed = sent ? isSealed(sent) : false
  const went = sent ? sentLine(sent, docketHasGone) : null
  return (
    <div className={`drop held${busy ? ' busy' : ''}`}>
      <input
        ref={input}
        type="file"
        accept={accept}
        style={{ display: 'none' }}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) onFile(file)
        }}
      />
      <span className="ic">
        <Icon name={busy ? 'clock' : 'tick'} size={18} />
      </span>
      <span className="nm">
        {title}
        {required ? <RequiredMark /> : null}
      </span>
      <button type="button" className="linkbtn file" onClick={() => viewer.show(paper)}>
        {paper.fileName} <Icon name="expand" size={11} />
      </button>
      <span className="hint">
        {size(paper.sizeBytes)} · {formatDate(paper.uploadedAt)}
        {!sealed && went ? ` · ${went}` : ''}
      </span>
      {/*
        What the envelope did with this one, off its own manifest entry. A
        paper that actually went is a record and cannot be swapped or taken
        off; one attached afterwards is still the desk's to correct.
      */}
      {sealed ? (
        <span className="hint">{went}</span>
      ) : (
        <span className="acts">
          <button type="button" className="linkbtn" disabled={busy} onClick={() => input.current?.click()}>
            Replace
          </button>
          {onRemove ? (
            <button type="button" className="linkbtn" disabled={busy} onClick={() => onRemove(paper)}>
              {busy ? 'Working' : 'Remove'}
            </button>
          ) : null}
        </span>
      )}
    </div>
  )
}

export interface Drawn {
  readonly name: string
  readonly note: string
  /** Absent before it exists, and then the name is just a fact. */
  readonly open?: (() => void) | undefined
}

/** The one DIMS writes itself. */
function DrawnCard({ title, drawn }: { title: string; drawn: Drawn }) {
  return (
    <div className="drop held drawn">
      <span className="ic">
        <Icon name="doc" size={18} />
      </span>
      <span className="nm">{title}</span>
      {drawn.open ? (
        <button type="button" className="linkbtn file" onClick={drawn.open}>
          {drawn.name} <Icon name="expand" size={11} />
        </button>
      ) : (
        <span className="file waiting">{drawn.name}</span>
      )}
      <span className="hint">{drawn.note}</span>
    </div>
  )
}

/** The red asterisk a required paper carries, as a required field does. */
function RequiredMark() {
  return (
    <span className="req" aria-label="required">
      *
    </span>
  )
}

function AttachCard({
  title,
  required,
  accept,
  busy,
  onFile,
}: {
  title: string
  required?: boolean | undefined
  accept: string
  busy: boolean
  onFile: (file: File) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  return (
    <button
      type="button"
      className={`drop${over ? ' over' : ''}${busy ? ' busy' : ''}`}
      disabled={busy}
      onClick={() => input.current?.click()}
      onDragOver={(event) => {
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault()
        setOver(false)
        const file = event.dataTransfer.files?.[0]
        if (file) onFile(file)
      }}
    >
      <input
        ref={input}
        type="file"
        accept={accept}
        style={{ display: 'none' }}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) onFile(file)
        }}
      />
      <span className="ic">
        <Icon name={busy ? 'clock' : 'upload'} size={18} />
      </span>
      <span className="nm">
        {title}
        {required ? <RequiredMark /> : null}
      </span>
      <span className="hint">
        {busy ? 'Attaching' : required ? 'Still needed · choose a file, or drop one' : 'Choose a file, or drop one'}
      </span>
    </button>
  )
}
