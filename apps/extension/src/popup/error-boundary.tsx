import { Component, type ErrorInfo, type ReactNode } from 'react'

import { lockVault } from '../lib/session'

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
}

/**
 * Catches unexpected React render failures (for example from a malformed
 * shared item) so the popup or full-vault tab degrades gracefully with a
 * recovery UI instead of unmounting to a blank screen.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Intentionally silent: secrets must not be logged to the console.
  }

  private handleReload = () => {
    this.setState({ error: null })
    window.location.reload()
  }

  private handleLock = () => {
    void lockVault().finally(() => {
      this.setState({ error: null })
      window.location.reload()
    })
  }

  override render() {
    if (!this.state.error) return this.props.children

    return (
      <div className="center stack" role="alert">
        <h1>Something went wrong</h1>
        <p className="muted">
          Montara Pass ran into an unexpected display error. Reload to recover, or lock your vault.
        </p>
        <div className="row">
          <button type="button" onClick={this.handleReload}>
            Reload
          </button>
          <button type="button" className="secondary" onClick={this.handleLock}>
            Lock vault
          </button>
        </div>
      </div>
    )
  }
}
