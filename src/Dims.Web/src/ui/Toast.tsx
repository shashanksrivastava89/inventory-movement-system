/**
 * Toasts. One line, bottom centre, saying what happened.
 *
 * `showError` prints the API's own sentence. The API answers a refused action
 * with a sentence written for the person who pressed the button — "Send the
 * docket first, whoever hands over the box has to have the papers before the
 * courier arrives" — and nothing here improves on that by rewording it.
 */

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { isOffline } from '../domain/remedy'
import { ApiError } from '../api/client'

export interface ToastApi {
  toast(message: string, kind?: 'ok' | 'err' | undefined, ms?: number | undefined): void
  /**
   * The API's own sentence, and the way out of it.
   *
   * `retry` is what to do again; a network failure has no server sentence
   * behind it and exactly one sensible answer, so it is offered here rather
   * than on every screen that can lose its connection.
   */
  showError(error: unknown, fix?: { label: string; onClick: () => void } | undefined): void
}

interface Shown {
  id: number
  message: string
  kind: 'ok' | 'err'
  fix?: { label: string; onClick: () => void } | undefined
}

const ToastContext = createContext<ToastApi | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<readonly Shown[]>([])
  const next = useRef(1)

  const raise = useCallback(
    (message: string, kind: 'ok' | 'err', ms?: number, fix?: { label: string; onClick: () => void }) => {
      const id = next.current++
      setShown((current) => [...current, { id, message, kind, ...(fix ? { fix } : {}) }])
      // One that offers a way out waits longer, because it has to be read.
      const life = ms ?? (fix ? 9000 : kind === 'err' ? 5200 : 3200)
      setTimeout(() => setShown((current) => current.filter((one) => one.id !== id)), life)
    },
    [],
  )

  const toast = useCallback<ToastApi['toast']>(
    (message, kind = 'ok', ms) => raise(message, kind, ms),
    [raise],
  )

  const showError = useCallback<ToastApi['showError']>(
    (error, fix) => {
      const said =
        error instanceof ApiError
          ? error.message
          : error instanceof Error && error.message
            ? error.message
            : 'Something went wrong.'
      // A connection that dropped says so in the words a person would use,
      // because "Failed to fetch" is the browser talking to itself.
      const offline = isOffline(error instanceof Error ? { message: error.message } : null)
      const message = offline ? 'That did not reach the server. Your connection may have dropped.' : said
      raise(message, 'err', undefined, fix)
    },
    [raise],
  )

  const api = useMemo<ToastApi>(() => ({ toast, showError }), [toast, showError])

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {shown.map((one) => (
          <div key={one.id} className={`toast ${one.kind}`}>
            <span>{one.message}</span>
            {one.fix ? (
              <button type="button" className="fix" onClick={one.fix.onClick}>
                {one.fix.label}
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext)
  if (!api) throw new Error('useToast outside ToastProvider')
  return api
}
