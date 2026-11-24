/**
 * The levers, and one sentence each — inside the sheet, not on the page.
 *
 * The screen this replaces printed eleven explanatory paragraphs, one under
 * every row, so somebody who came to change one thing read ten explanations of
 * things they were not changing. An explanation is worth reading at the moment
 * of the decision and nowhere else.
 *
 * This is also where the seven optional screens are turned back on, which is
 * why Settings itself can never be one of them.
 */

import { useEffect, useState } from 'react'
import { dims, type SettingRow } from '../../api/client'
import { useAction, useResource } from '../../app/cache'
import { useSession } from '../../app/session'
import {
  FLAG_CHOICES,
  HIDEABLE,
  consequenceFor,
  fieldLabel,
  groupSettings,
  hiddenValueFrom,
  isMoney,
  provenance,
  savedToast,
  settingsHeading,
  settingsSub,
  shownKeys,
  shownValue,
  verbsFor,
  type Flag,
} from '../../domain/settings'
import type { HideKey } from '../../app/routes'
import {
  Check,
  Eyebrow,
  Field,
  FieldMsg,
  FieldNote,
  Input,
  Page,
  PillButton,
  Toggle,
  useSheet,
  useToast,
  type SheetCtl,
} from '../../ui'
import { FORM } from '../../ui/Sheet'

export function Settings() {
  const session = useSession()
  const sheet = useSheet()
  const toast = useToast()
  const settings = useResource('admin-settings', () => dims.adminSettings(), { maxAge: 10_000 })
  const [pending, setPending] = useState<string | null>(null)

  const rows = settings.data ?? []
  const mayChange = session.can('SYS_ADMIN')

  const save = useAction(
    async (key: string, value: string) => dims.changeSetting(key, value),
    { invalidate: ['admin-settings'] },
  )

  const change = async (row: SettingRow) => {
    const verbs = verbsFor(row)
    const next =
      row.key === 'HIDDEN_SCREENS'
        ? await sheet.open<string>({
            eyebrow: 'Setting',
            title: row.label,
            sub: consequenceFor(row.key),
            body: (ctl) => <SidebarBody ctl={ctl} value={row.value} />,
            actions: [
              { label: verbs.back, value: null, tone: 'sec' },
              { label: verbs.save, value: FORM, tone: 'primary' },
            ],
          })
        : row.kind === 'boolean'
          ? await sheet.open<string>({
              eyebrow: 'Setting',
              title: row.label,
              sub: consequenceFor(row.key),
              body: (ctl) => <FlagBody ctl={ctl} value={row.value} />,
              actions: [
                { label: verbs.back, value: null, tone: 'sec' },
                { label: verbs.save, value: FORM, tone: 'primary' },
              ],
            })
          : await sheet.open<string>({
              eyebrow: 'Setting',
              title: row.label,
              sub: consequenceFor(row.key),
              body: (ctl) => <ValueBody ctl={ctl} row={row} />,
              actions: [
                { label: verbs.back, value: null, tone: 'sec' },
                { label: verbs.save, value: FORM, tone: 'primary' },
              ],
            })

    if (next === null || next === row.value) return
    setPending(row.key)
    const done = await save.run(row.key, next)
    setPending(null)
    if (!done) return
    settings.refresh()
    // The sidebar and the pause banner both read the session, so it follows at
    // once rather than at the next reload.
    session.refresh()
    toast.toast(savedToast(row, next))
  }

  return (
    <Page head={settingsHeading(rows, settings.loading && !settings.data)} sub={settingsSub(mayChange)}>
      {settings.error ? <FieldMsg kind="block" error={settings.error} /> : null}
      {save.refusal ? <FieldMsg kind="block" error={save.refusal} /> : null}

      <div className="card mt-20">
        {groupSettings(rows).map((block) => (
          <div key={block.eyebrow}>
            <Eyebrow style={{ padding: '16px 20px 2px' }}>{block.eyebrow}</Eyebrow>
            {block.rows.map((row) => (
              <div className="korow" key={row.key}>
                <span className="fv">
                  <span className="f">{row.label}</span>
                  <span className={isMoney(row.key) || row.kind === 'number' ? 'v' : 'v plain'}>
                    {shownValue(row)}
                    <span className="note">{provenance(row)}</span>
                  </span>
                </span>
                {mayChange ? (
                  <PillButton size="sm" busy={pending === row.key} onClick={() => void change(row)}>
                    Change
                  </PillButton>
                ) : (
                  <span />
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
    </Page>
  )
}

/*
 * Each of these seeds the sheet on mount. Without it, opening one and
 * pressing the verb without touching the control submitted nothing at all,
 * and the sheet closed as though it had saved.
 */
function FlagBody({ ctl, value }: { ctl: SheetCtl<string>; value: string }) {
  const [answer, setAnswer] = useState<Flag>(value === 'true' ? 'true' : 'false')
  useEffect(() => {
    ctl.set(answer)
  }, [ctl, answer])
  return (
    <Toggle
      options={FLAG_CHOICES}
      value={answer}
      onPick={(next) => {
        setAnswer(next)
        ctl.set(next)
      }}
      wide
    />
  )
}

function ValueBody({ ctl, row }: { ctl: SheetCtl<string>; row: SettingRow }) {
  const [answer, setAnswer] = useState(row.value)
  const wrong =
    row.kind === 'number' && answer.trim() && !/^\d+(\.\d+)?$/.test(answer.trim())
      ? 'This one is a number.'
      : null
  useEffect(() => {
    ctl.set(answer)
    ctl.block(wrong)
  }, [ctl, answer, wrong])
  return (
    <Field label={fieldLabel(row)}>
      <Input
        autoFocus
        value={answer}
        inputMode={row.kind === 'number' ? 'decimal' : 'text'}
        onChange={setAnswer}
      />
      <FieldNote>{wrong}</FieldNote>
    </Field>
  )
}

/** Ticked means shown. The value written back is the ones that are not. */
function SidebarBody({ ctl, value }: { ctl: SheetCtl<string>; value: string }) {
  const [ticked, setTicked] = useState<Set<HideKey>>(() => shownKeys(value))
  useEffect(() => {
    ctl.set(hiddenValueFrom(ticked))
  }, [ctl, ticked])
  const toggle = (key: HideKey, on: boolean) => {
    const next = new Set(ticked)
    if (on) next.add(key)
    else next.delete(key)
    setTicked(next)
  }
  return (
    <>
      <Eyebrow>Show in the sidebar</Eyebrow>
      <div className="mt-8">
        {HIDEABLE.map((one) => (
          <Check key={one.key} checked={ticked.has(one.key)} onChange={(on) => toggle(one.key, on)}>
            {one.label}
          </Check>
        ))}
      </div>
    </>
  )
}
