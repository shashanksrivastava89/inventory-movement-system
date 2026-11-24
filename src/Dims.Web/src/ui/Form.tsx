/**
 * Form controls.
 *
 * `BigInput` is the wizard's one-question-per-screen control: 64px tall,
 * because it is the only thing on the page and should look like it. `Input` is
 * the dense variant for a sheet or a row of facts.
 *
 * A field has a label and, when something is wrong, one message. It never has
 * a paragraph explaining what to type.
 */

import { createContext, useContext, useId, type ReactNode } from 'react'
import { clamp, type ShapeName } from '../domain/shapes'
import { Icon } from './Icon'

/**
 * What a field tells the control inside it.
 *
 * `<label>` had no `htmlFor` and did not wrap its input, so clicking a label
 * did nothing and a screen reader read every box in every sheet as unlabelled.
 * The id cannot be written at the call site — two sheets open the same body —
 * so the field makes one and the control takes it from here.
 *
 * A field holding two controls has to name one of them itself, by passing an
 * explicit `id`: two inputs cannot share an id, and the label can only point
 * at one of them anyway.
 */
interface FieldBond {
  readonly id: string
  /** The message under the field, when there is one, for `aria-describedby`. */
  readonly describedBy?: string | undefined
}

const FieldCtx = createContext<FieldBond | null>(null)

/** The id and description a control should wear, when it sits inside a Field. */
export function useFieldBond(own: { id?: string | undefined } = {}): {
  id?: string | undefined
  'aria-describedby'?: string | undefined
} {
  const bond = useContext(FieldCtx)
  const id = own.id ?? bond?.id
  return {
    ...(id ? { id } : {}),
    ...(bond?.describedBy ? { 'aria-describedby': bond.describedBy } : {}),
  }
}

/**
 * The one sentence a field is allowed, drawn only when there is one.
 *
 * It is the same red the page uses for a refusal, a size down, because it is
 * about one control rather than the whole screen.
 */
export function FieldNote({ children }: { children: string | null | undefined }) {
  if (!children) return null
  return (
    <div className="field-msg block sm">
      <Icon name="bang" size={15} />
      <span>{children}</span>
    </div>
  )
}

export function Field({
  label,
  optional,
  required,
  msg,
  as,
  children,
}: {
  label: string
  optional?: boolean | undefined
  /**
   * A red asterisk after the label, as Sample Ordering marks a field that must
   * be answered. On the Papers step every paper looked mandatory because
   * nothing said which were not (note 10); now both are said.
   */
  required?: boolean | undefined
  msg?: ReactNode | undefined
  /**
   * `group` for a set of buttons — chips, a toggle, a checkbox. A `<label>`
   * can only point at one control, and pointing it at the first chip tells a
   * screen reader that the question is the first answer.
   */
  as?: 'field' | 'group' | undefined
  children: ReactNode
}) {
  const id = useId()
  const labelId = `${id}-lbl`
  const msgId = `${id}-msg`
  const said = (
    <>
      {label}
      {required ? (
        <span className="req" aria-hidden="true">
          *
        </span>
      ) : null}{' '}
      {optional ? <span className="optional">(optional)</span> : null}
    </>
  )

  if (as === 'group') {
    return (
      <div className="fld" role="group" aria-labelledby={labelId} {...(msg ? { 'aria-describedby': msgId } : {})}>
        <span className="lbl" id={labelId}>
          {said}
        </span>
        {children}
        {msg ? <span id={msgId}>{msg}</span> : null}
      </div>
    )
  }

  return (
    <FieldCtx.Provider value={{ id, ...(msg ? { describedBy: msgId } : {}) }}>
      <div className="fld">
        <label className="lbl" htmlFor={id}>
          {said}
        </label>
        {children}
        {msg ? <span id={msgId}>{msg}</span> : null}
      </div>
    </FieldCtx.Provider>
  )
}

interface InputProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string | undefined
  type?: 'text' | 'date' | 'number' | 'tel' | 'email' | 'datetime-local' | undefined
  inputMode?: 'text' | 'numeric' | 'decimal' | 'tel' | undefined
  autoFocus?: boolean | undefined
  disabled?: boolean | undefined
  max?: string | undefined
  min?: string | undefined
  id?: string | undefined
  block?: boolean | undefined
  /**
   * What this field will hold — and, by the same rule, what it will not.
   *
   * A field with a shape cannot take a wrong character: the eleventh digit of
   * a mobile number does nothing, a letter in a pin code does nothing, and a
   * pasted "+91 98765 43210" keeps the ten digits out of it. That is a
   * different thing from telling somebody afterwards what you wanted, and it
   * is the right thing wherever the rule is about characters and length.
   *
   * It cannot say a value is *unfinished*, because every complete one is typed
   * through an incomplete one — so `fieldProblems` still says "a mobile is ten
   * digits", and the two agree because they read the same table.
   */
  shape?: ShapeName | undefined
  onEnter?: (() => void) | undefined
  'aria-label'?: string | undefined
}

export function BigInput(props: InputProps) {
  return <Box {...props} className="big" />
}

export function Input(props: InputProps & { multiline?: boolean | undefined; rows?: number | undefined }) {
  if (props.multiline) {
    const { multiline: _multiline, onEnter: _onEnter, rows, block, ...rest } = props
    void _multiline
    void _onEnter
    return (
      <TextArea {...rest} rows={rows ?? 3} {...(block ? { block } : {})} />
    )
  }
  return <Box {...props} className="input" />
}

function TextArea(props: InputProps & { rows: number }) {
  const bond = useFieldBond({ ...(props.id ? { id: props.id } : {}) })
  return (
    <textarea
      className={props.block ? 'input is-block' : 'input'}
      rows={props.rows}
      value={props.value}
      placeholder={props.placeholder ?? ''}
      disabled={props.disabled ?? false}
      {...bond}
      {...(props['aria-label'] ? { 'aria-label': props['aria-label'] } : {})}
      onChange={(event) => props.onChange(props.shape ? clamp(props.shape, event.target.value) : event.target.value)}
    />
  )
}

function Box({ className, ...props }: InputProps & { className: string }) {
  const bond = useFieldBond({ ...(props.id ? { id: props.id } : {}) })
  const shape = props.shape
  return (
    <input
      className={props.block ? `${className} is-block` : className}
      type={props.type ?? 'text'}
      value={props.value}
      placeholder={props.placeholder ?? ''}
      disabled={props.disabled ?? false}
      autoFocus={props.autoFocus ?? false}
      {...(props.inputMode ? { inputMode: props.inputMode } : {})}
      {...(props.max ? { max: props.max } : {})}
      {...(props.min ? { min: props.min } : {})}
      {...bond}
      {...(props['aria-label'] ? { 'aria-label': props['aria-label'] } : {})}
      onChange={(event) => props.onChange(shape ? clamp(shape, event.target.value) : event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && props.onEnter) props.onEnter()
      }}
    />
  )
}

export function Select({
  value,
  onChange,
  options,
  placeholder,
  disabled,
  id,
}: {
  value: string
  onChange: (value: string) => void
  options: readonly { value: string; label: string }[]
  placeholder?: string | undefined
  disabled?: boolean | undefined
  id?: string | undefined
}) {
  const bond = useFieldBond({ ...(id ? { id } : {}) })
  return (
    <select
      className="input"
      value={value}
      disabled={disabled ?? false}
      {...bond}
      onChange={(event) => onChange(event.target.value)}
    >
      {placeholder ? <option value="">{placeholder}</option> : null}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}

/** Picking the picked one unpicks it. */
export function Chips<T extends string>({
  options,
  value,
  onPick,
  small,
  disabled,
}: {
  options: readonly { value: T; label: string; sub?: string | undefined; disabled?: boolean | undefined }[]
  value: T | null
  onPick: (value: T | null) => void
  small?: boolean | undefined
  disabled?: boolean | undefined
}) {
  /*
   * More than four of one kind line up in a grid.
   *
   * Eight purpose chips in a ragged three-row wrap was the single most
   * cluttered thing in the wizard: no two of them shared an edge, so the eye
   * had nowhere to rest and the group read as scattered rather than as a list
   * of eight answers to one question. Four or fewer still flow, because a grid
   * of three would leave a hole.
   */
  const many = options.length > 4
  return (
    <div className={many ? 'chips grid' : 'chips'}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`opt${small ? ' sm' : ''}${value === option.value ? ' on' : ''}`}
          aria-pressed={value === option.value}
          disabled={disabled || option.disabled || false}
          onClick={() => onPick(value === option.value ? null : option.value)}
        >
          {option.label}
          {option.sub ? <span className="optional">{option.sub}</span> : null}
        </button>
      ))}
    </div>
  )
}

/** Two or three answers, one of which is always chosen. */
export function Toggle<T extends string>({
  options,
  value,
  onPick,
  wide,
  small,
}: {
  options: readonly { value: T; label: string }[]
  value: T | null
  onPick: (value: T) => void
  wide?: boolean | undefined
  /** For a list's head, where it sits beside the eyebrow rather than under a question. */
  small?: boolean | undefined
}) {
  return (
    <span className={['tog', wide ? 'wide' : '', small ? 'sm' : ''].filter(Boolean).join(' ')}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={value === option.value ? 'on' : ''}
          aria-pressed={value === option.value}
          onClick={() => onPick(option.value)}
        >
          {option.label}
        </button>
      ))}
    </span>
  )
}

export function Check({
  checked,
  onChange,
  children,
}: {
  checked: boolean
  onChange: (value: boolean) => void
  children: ReactNode
}) {
  return (
    <button type="button" className="check" aria-pressed={checked} onClick={() => onChange(!checked)}>
      <span className={checked ? 'tick ok' : 'tick off'}>
        {checked ? <Icon name="tick" size={15} stroke={2.4} /> : null}
      </span>
      <span>{children}</span>
    </button>
  )
}

/** A question with its answer on the same line. */
export function AskRow({ question, children }: { question: ReactNode; children: ReactNode }) {
  return (
    <div className="row">
      <span>{question}</span>
      {children}
    </div>
  )
}
