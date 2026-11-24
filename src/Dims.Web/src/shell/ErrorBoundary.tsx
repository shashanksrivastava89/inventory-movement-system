/**
 * A screen that throws must not take the application with it.
 *
 * Without this, one bad render blanks the whole page: the chrome, the
 * navigation and any way back all go, and all a person can do is reload and
 * hope. With it the failure is contained, the rest of the app keeps working,
 * and the error is on screen rather than only in a console nobody has open.
 */

import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
  /** Changing this resets the boundary — the address, so a move clears it. */
  resetKey?: string
}

interface State {
  error: Error | null
  componentStack: string | null
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, componentStack: null }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.setState({ componentStack: info.componentStack ?? null })
    // Kept in the console too, so a developer with devtools open gets the full
    // stack rather than the summary shown to the user.
    console.error('Screen failed to render:', error, info.componentStack)
  }

  override componentDidUpdate(previous: Props): void {
    if (previous.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null, componentStack: null })
    }
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children

    return (
      <div className="pane">
        <h1 className="h1">This screen could not be shown.</h1>
        <div className="sub">Nothing was saved. Everything else still works.</div>
        <pre className="draft mt-16">
          {this.state.error.message}
          {this.state.componentStack ? `\n${this.state.componentStack.split('\n').slice(0, 6).join('\n')}` : ''}
        </pre>
      </div>
    )
  }
}
