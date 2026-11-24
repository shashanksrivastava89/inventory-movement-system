/**
 * Sheets — the only place an irreversible act happens.
 *
 * The shape is fixed on purpose: an eyebrow, the question, one line saying
 * what it does, and two verbs. Never OK and Cancel: at the moment somebody is
 * deciding, "OK" is the one word that does not say what they are agreeing to.
 *
 * `open` resolves to whatever the chosen action carries, or null if the sheet
 * was dismissed. A body that is a form calls `ctl.set(value)` as it changes and
 * marks its action `FORM`, so the verb submits what the form holds.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { clamp, type ShapeName } from '../domain/shapes'
import { useFocusTrap, useRestoreFocus, isTopLayer } from './focus'
import { useLockScroll } from './lockScroll'

/** An action whose value is whatever the body last set. */
export const FORM = Symbol('form value')

export interface SheetAction<T> {
  readonly label: string
  /** null dismisses. FORM submits what the body holds. */
  readonly value: T | null | typeof FORM
  readonly tone?: 'primary' | 'sec' | 'quiet' | 'dark' | undefined
}

export interface SheetCtl<T> {
  /**
   * Hold the body's current answer, for an action marked FORM.
   *
   * A body seeds on mount and sets again on every change. The seed is what
   * makes the dirty guard possible: the sheet keeps the first value it is
   * given and compares later ones against it, so "has this person typed
   * anything" is answered without the sheet knowing what a field is.
   */
  set(value: T): void
  /** Close now, resolving with this value. */
  done(value: T | null): void
  /** Show a sentence under the actions without closing. */
  setError(message: string | null): void
  /**
   * Grey the verb and say why, as the body is typed rather than after it is
   * pressed. A form that refuses only on submit makes somebody guess which
   * field it meant; this puts the sentence next to the button that is off.
   */
  block(reason: string | null): void
  /**
   * What the body holds now has been kept -- a mail composed from it, facts
   * written to the movement -- so closing loses nothing and does not ask.
   * The pickup request asked "You have typed something" after every compose,
   * which read as the work being unfinished (28-Sep-2026). A later change
   * makes it dirty again.
   */
  saved(): void
}

export interface SheetSpec<T> {
  readonly eyebrow?: string | undefined
  readonly title: string
  /** One line: what pressing the primary verb does. Never a paragraph. */
  readonly sub?: string | undefined
  readonly body?: ReactNode | ((ctl: SheetCtl<T>) => ReactNode) | undefined
  readonly actions?: readonly SheetAction<T>[] | undefined
  /** Return a sentence to keep the sheet open and show it. */
  readonly validate?: ((value: T | null) => string | null) | undefined
  readonly wide?: boolean | undefined
}

export interface ConfirmSpec {
  readonly eyebrow: string
  readonly question: string
  /** The one line that says what happens. */
  readonly consequence: string
  readonly yes: string
  readonly no: string
  readonly danger?: boolean | undefined
}

export interface SheetApi {
  open<T = string>(spec: SheetSpec<T>): Promise<T | null>
  confirm(spec: ConfirmSpec): Promise<boolean>
  askText(spec: {
    eyebrow?: string | undefined
    title: string
    sub?: string | undefined
    placeholder?: string | undefined
    action: string
    back: string
    /** The sentence shown when the box is empty. Its presence makes it required. */
    requiredMessage?: string | undefined
    /** What the box will hold. A twelve-digit number takes no thirteenth. */
    shape?: ShapeName | undefined
    multiline?: boolean | undefined
  }): Promise<string | null>
  close(): void
}

interface Live {
  readonly spec: SheetSpec<unknown>
  readonly resolve: (value: unknown) => void
}

const SheetContext = createContext<SheetApi | null>(null)

export function SheetProvider({ children }: { children: ReactNode }) {
  const [live, setLive] = useState<Live | null>(null)
  const liveRef = useRef<Live | null>(null)
  liveRef.current = live

  const finish = useCallback((value: unknown) => {
    const current = liveRef.current
    liveRef.current = null
    setLive(null)
    current?.resolve(value)
  }, [])

  const open = useCallback(
    <T,>(spec: SheetSpec<T>): Promise<T | null> =>
      new Promise<T | null>((resolve) => {
        setLive({ spec: spec as SheetSpec<unknown>, resolve: resolve as (value: unknown) => void })
      }),
    [],
  )

  const api = useMemo<SheetApi>(
    () => ({
      open,
      close: () => finish(null),
      confirm: (spec) =>
        open<'yes'>({
          eyebrow: spec.eyebrow,
          title: spec.question,
          sub: spec.consequence,
          actions: [
            { label: spec.no, value: null, tone: 'sec' },
            { label: spec.yes, value: 'yes', tone: spec.danger ? 'dark' : 'primary' },
          ],
        }).then((value) => value === 'yes'),
      askText: (spec) =>
        open<string>({
          ...(spec.eyebrow ? { eyebrow: spec.eyebrow } : {}),
          title: spec.title,
          ...(spec.sub ? { sub: spec.sub } : {}),
          body: (ctl) => (
            <AskText ctl={ctl} placeholder={spec.placeholder} shape={spec.shape} multiline={spec.multiline} />
          ),
          actions: [
            { label: spec.back, value: null, tone: 'sec' },
            { label: spec.action, value: FORM, tone: 'primary' },
          ],
          ...(spec.requiredMessage
            ? {
                validate: (value: string | null) =>
                  value && value.trim() ? null : (spec.requiredMessage ?? null),
              }
            : {}),
        }),
    }),
    [open, finish],
  )

  return (
    <SheetContext.Provider value={api}>
      {children}
      {live ? <SheetLayer key={keyOf(live)} live={live} finish={finish} /> : null}
    </SheetContext.Provider>
  )
}

let opened = 0
const keys = new WeakMap<object, number>()
function keyOf(live: Live): number {
  const existing = keys.get(live)
  if (existing !== undefined) return existing
  opened += 1
  keys.set(live, opened)
  return opened
}

function AskText({
  ctl,
  placeholder,
  shape,
  multiline,
}: {
  ctl: SheetCtl<string>
  placeholder?: string | undefined
  shape?: ShapeName | undefined
  multiline?: boolean | undefined
}) {
  const [text, setText] = useState('')
  // The seed the dirty guard measures against. Without it, one typed
  // character reads as the starting state and a stray click throws it away.
  useEffect(() => {
    ctl.set('')
  }, [ctl])
  const change = (typed: string) => {
    // The box holds what the shape allows and nothing else, so the thirteenth
    // digit of a twelve-digit number simply never arrives.
    const value = shape ? clamp(shape, typed) : typed
    setText(value)
    ctl.set(value)
    ctl.setError(null)
  }
  const common = {
    className: 'input',
    value: text,
    placeholder: placeholder ?? '',
    onChange: (event: { target: { value: string } }) => change(event.target.value),
  }
  // Enter is the sheet's, for every sheet, so this one is an ordinary box.
  return multiline ? <textarea {...common} rows={4} /> : <input {...common} />
}

function SheetLayer({ live, finish }: { live: Live; finish: (value: unknown) => void }) {
  const { spec } = live
  /*
   * Enter has to reach the same `press` the button runs, and `press` is
   * rebuilt every render while the listener is attached once. A ref is the
   * join: the listener always calls the newest one.
   */
  const pressRef = useRef<((action: SheetAction<unknown>) => void) | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [blocked, setBlocked] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const form = useRef<unknown>(null)
  const seed = useRef<string | null>(null)
  const dirty = useRef(false)
  const box = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const subId = useId()

  useLockScroll(true)
  useRestoreFocus()
  useFocusTrap(box)

  const ctl = useMemo<SheetCtl<unknown>>(
    () => ({
      set: (value) => {
        form.current = value
        /*
         * The first value a body hands over is what it started with; anything
         * different after that is somebody's typing. Compared as JSON because
         * a form's answer is a flat object of strings — and because the sheet
         * must not need to know what any particular body holds.
         */
        const now = JSON.stringify(value ?? null)
        if (seed.current === null) seed.current = now
        else if (now !== seed.current) dirty.current = true
      },
      done: (value) => finish(value),
      setError,
      block: setBlocked,
      saved: () => {
        seed.current = JSON.stringify(form.current ?? null)
        dirty.current = false
      },
    }),
    [finish],
  )

  /**
   * Leaving with something typed in it.
   *
   * A click anywhere outside the sheet closed it and threw the answer away — a
   * subject line, a re-typed box count, a reason — and there was no way to get
   * any of it back. Escape did the same. Both now ask, once, and only when
   * there is something to lose.
   */
  const leave = useCallback(() => {
    if (dirty.current) setAsking(true)
    else finish(null)
  }, [finish])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isTopLayer(box.current)) return
      if (event.key === 'Escape') {
        event.stopPropagation()
        leave()
        return
      }
      /*
       * Enter presses the verb, for every sheet. It used to work only in
       * `askText`, which is why the one-line "Record the e-way bill number"
       * sheet needed the mouse. A textarea keeps Enter for the newline and
       * takes the modifier instead.
       */
      if (event.key !== 'Enter') return
      const here = document.activeElement
      if (!(here instanceof HTMLElement) || !box.current?.contains(here)) return
      if (here instanceof HTMLButtonElement || here instanceof HTMLAnchorElement) return
      if (here instanceof HTMLTextAreaElement && !(event.metaKey || event.ctrlKey)) return
      const verb = (spec.actions ?? []).find((action) => action.value !== null)
      if (!verb) return
      event.preventDefault()
      pressRef.current?.(verb)
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [leave, spec.actions])

  const actions = spec.actions ?? [{ label: 'Close', value: null, tone: 'sec' as const }]

  const press = (action: SheetAction<unknown>) => {
    if (action.value === null) {
      leave()
      return
    }
    if (action.value === FORM && blocked) {
      setError(blocked)
      return
    }
    const value = action.value === FORM ? form.current : action.value
    const refusal = spec.validate?.(value ?? null) ?? null
    if (refusal) {
      setError(refusal)
      return
    }
    finish(value)
  }
  pressRef.current = press

  /**
   * The question sits *over* the sheet rather than replacing it.
   *
   * Replacing it unmounts the body, and unmounting the body is what loses the
   * typing — so "Keep editing" would have handed back an empty form, which is
   * the bug this guard exists to prevent, wearing a politer face.
   */
  const guard = asking ? (
    <div className="backdrop">
      <div className="sheet" role="alertdialog" aria-modal="true" aria-label="You have typed something">
        <div className="h1">You have typed something.</div>
        <div className="sub">Closing now throws it away.</div>
        <div className="actions">
          <button type="button" className="cta sm sec" onClick={() => finish(null)}>
            Discard it
          </button>
          <button type="button" className="cta sm" data-autofocus onClick={() => setAsking(false)}>
            Keep editing
          </button>
        </div>
      </div>
    </div>
  ) : null

  return (
    <>
    <div
      className="backdrop"
      {...(asking ? { inert: '' } : {})}
      onMouseDown={(event) => event.target === event.currentTarget && leave()}
    >
      <div
        className={spec.wide ? 'sheet wide' : 'sheet'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        {...(spec.sub ? { 'aria-describedby': subId } : {})}
        ref={box}
      >
        {spec.eyebrow ? <div className="sect">{spec.eyebrow}</div> : null}
        <div className="h1" id={titleId} style={{ marginTop: spec.eyebrow ? 8 : 0 }}>
          {spec.title}
        </div>
        {spec.sub ? (
          <div className="sub" id={subId}>
            {spec.sub}
          </div>
        ) : null}
        {spec.body ? (
          <div className="mt-18">{typeof spec.body === 'function' ? spec.body(ctl) : spec.body}</div>
        ) : null}
        {error ? (
          <div className="field-msg block" role="alert">
            {error}
          </div>
        ) : null}
        <div className="actions">
          {actions.map((action) => {
            const off = action.value === FORM ? blocked : null
            return (
              <button
                key={action.label}
                type="button"
                className={`cta sm${action.tone && action.tone !== 'primary' ? ` ${action.tone}` : ''}${off ? ' off' : ''}`}
                disabled={Boolean(off)}
                onClick={() => press(action)}
              >
                {action.label}
              </button>
            )
          })}
          {blocked ? (
            <span className="why" role="status">
              {blocked}
            </span>
          ) : null}
        </div>
      </div>
    </div>
    {guard}
    </>
  )
}

export function useSheet(): SheetApi {
  const api = useContext(SheetContext)
  if (!api) throw new Error('useSheet outside SheetProvider')
  return api
}
