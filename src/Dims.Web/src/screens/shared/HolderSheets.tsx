/**
 * The holder's acts that are asked in a sheet, for whichever screen takes them.
 *
 * Three screens record them — the requester's own page, the desk's movement
 * page, and the case page acting for somebody — and each had its own idea of
 * them. The requester's composed the case-log mail and asked for its number;
 * the desk's pressed nothing ("Log the installation call is not done from this
 * screen"); the case page recorded an arrival dated today, whatever the date.
 * One sheet each, here. They only ask: each screen still records through its
 * own runner, so a refusal lands where that screen has always shown one.
 */

import { useEffect, useState } from 'react'
import { engineerCallMail } from '../../app/store/actions'
import { CopyMail, Field, FORM, Input, useSheet, useToast, type SheetCtl } from '../../ui'

/** Midday, so a date typed in India is not yesterday by the time it is stored. */
export function noon(day: string): string {
  return new Date(`${day}T12:00:00`).toISOString()
}

/** Today, as the date box takes it. */
function todayIso(): string {
  return new Date().toISOString().slice(0, 10)
}

export interface ArrivalAnswer {
  /** Midday on the day it arrived, as an instant. */
  readonly at: string
  readonly serviceCaseNumber?: string | undefined
  /** Midday on the day the engineer installed it, where they have been by now. */
  readonly installedOn?: string | undefined
}

export interface CaseLogAnswer {
  readonly serviceCaseNumber?: string | undefined
}

interface ArrivalForm {
  day: string
  caseNumber: string
  installed: string
}

export function useHolderSheets() {
  const sheet = useSheet()
  const toast = useToast()

  /**
   * When it arrived — and, for a purpose with a case log, the number.
   *
   * Jorja: after "Confirm it arrived", always ask for the case log number, as
   * optional. It is the moment somebody is standing next to the box with the
   * engineer's visit on their mind. Not asked where the number is already on
   * file, nor for a purpose Case Log India is never told about.
   */
  const askArrival = async (input: {
    readonly plugAndPlay: boolean
    readonly askCaseNumber: boolean
  }): Promise<ArrivalAnswer | null> => {
    /*
     * "Confirm the delivery" (28-Sep): tell us what you know, the rest is
     * worked out. An installation date says the engineer has been as well,
     * and it cannot be before the day it arrived.
     */
    const answer = await sheet.open<ArrivalForm>({
      eyebrow: 'Delivered',
      title: 'Confirm the delivery',
      sub: 'Tell us what you know; the rest is worked out.',
      body: (ctl) => <ArrivalBody ctl={ctl} askCaseNumber={input.askCaseNumber} askInstalled={!input.plugAndPlay} />,
      actions: [
        { label: 'Not yet', value: null, tone: 'sec' },
        { label: 'Confirm the delivery', value: FORM, tone: 'primary' },
      ],
      validate: (value) =>
        !value?.day
          ? 'Pick the date it arrived.'
          : value.installed && value.installed < value.day
            ? 'It cannot have been installed before it arrived.'
            : null,
    })
    if (!answer?.day) return null
    const number = answer.caseNumber.trim()
    return {
      at: noon(answer.day),
      ...(number ? { serviceCaseNumber: number } : {}),
      ...(answer.installed ? { installedOn: noon(answer.installed) } : {}),
    }
  }

  /**
   * The case-log mail, composed, to send from Outlook and record as logged.
   *
   * The composer is told which call it is — the installation, or the engineer
   * who takes it out — rather than guessing from whether the demo was released.
   */
  const askCaseLog = async (input: {
    readonly legId: string
    readonly takingItOut: boolean
  }): Promise<CaseLogAnswer | null> => {
    const mail = await engineerCallMail(input.legId, input.takingItOut).catch((error: unknown) => {
      toast.showError(error)
      return null
    })
    if (!mail) return null
    const answer = await sheet.open<{ caseNumber: string }>({
      eyebrow: 'Case Log India',
      title: input.takingItOut ? 'Book the engineer to take it out' : 'Log the installation call',
      sub: 'Send it from Outlook, then record it here.',
      wide: true,
      body: (ctl) => <LogBody ctl={ctl} mail={mail} />,
      actions: [
        { label: 'Not now', value: null, tone: 'sec' },
        { label: 'Record it as logged', value: FORM, tone: 'primary' },
      ],
    })
    if (!answer) return null
    const number = answer.caseNumber.trim()
    return number ? { serviceCaseNumber: number } : {}
  }

  /** The number Case Log India gave back, for a call logged without one. */
  const askCaseNumber = async (): Promise<string | null> => {
    const number = await sheet.askText({
      eyebrow: 'Case Log India',
      title: 'Add the case log number',
      sub: 'The number Case Log India sent back for the installation call.',
      placeholder: 'From Case Log India',
      action: 'Add it',
      back: 'Not yet',
      requiredMessage: 'The number goes here.',
    })
    return number?.trim() ? number.trim() : null
  }

  return { askArrival, askCaseLog, askCaseNumber }
}

// ---- what the sheets hold --------------------------------------------------------

function ArrivalBody({
  ctl,
  askCaseNumber,
  askInstalled,
}: {
  ctl: SheetCtl<ArrivalForm>
  askCaseNumber: boolean
  askInstalled: boolean
}) {
  const today = todayIso()
  const [day, setDay] = useState(today)
  const [caseNumber, setCaseNumber] = useState('')
  const [installed, setInstalled] = useState('')
  useEffect(() => {
    ctl.set({ day, caseNumber, installed })
  }, [ctl, day, caseNumber, installed])
  return (
    <div className="sheetcol">
      <Field label="Delivered on">
        <Input type="date" value={day} max={today} onChange={setDay} />
      </Field>
      {askInstalled ? (
        <Field label="Installed on" optional>
          <Input type="date" value={installed} min={day} max={today} onChange={setInstalled} />
          <span className="hint">If the engineer has already been. It starts the demo clock.</span>
        </Field>
      ) : null}
      {askCaseNumber ? (
        <Field label="Case log number" optional>
          <Input value={caseNumber} onChange={setCaseNumber} placeholder="From Case Log India, if it has come" />
        </Field>
      ) : null}
    </div>
  )
}

function LogBody({
  ctl,
  mail,
}: {
  ctl: SheetCtl<{ caseNumber: string }>
  mail: { email: { to: string; cc: string[]; subject: string; body: string }; mailto: string }
}) {
  const [caseNumber, setCaseNumber] = useState('')
  useEffect(() => {
    ctl.set({ caseNumber })
  }, [ctl, caseNumber])
  return (
    <div className="sheetcol">
      <CopyMail to={[mail.email.to]} cc={mail.email.cc} subject={mail.email.subject} body={mail.email.body} />
      <a className="linkbtn" href={mail.mailto}>
        Open it in Outlook
      </a>
      <Field label="Case number, if they gave you one" optional>
        <Input value={caseNumber} onChange={setCaseNumber} placeholder="From Case Log India" />
      </Field>
    </div>
  )
}
