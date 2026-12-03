import { Component, type ErrorInfo, type ReactNode } from 'react'

type Props = { children: ReactNode; /** When this changes (the route), a shown error is cleared. */ resetKey?: string }
type State = { error: Error | null }

/** Catches a crash inside one screen so the menu and the rest of the app keep working. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Screen error:', error, info.componentStack)
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null })
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="ui-empty ui-error" role="alert">
        <strong>This screen ran into a problem.</strong>
        <p>Nothing was lost or changed. You can try again, or open another screen from the menu.</p>
        <div className="ui-error-actions">
          <button type="button" className="btn primary" onClick={() => this.setState({ error: null })}>Try again</button>
          <button type="button" className="btn" onClick={() => window.location.reload()}>Reload the page</button>
        </div>
        <details className="small muted"><summary>Technical detail</summary><code>{this.state.error.message}</code></details>
      </div>
    )
  }
}
