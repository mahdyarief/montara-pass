import { IconAlertTriangle, IconRefresh } from '@tabler/icons-react'
import { Component, type ErrorInfo, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'

interface ErrorBoundaryProps {
  children: ReactNode
  /** Optional custom fallback renderer. */
  fallback?: (props: { error: Error; reset: () => void }) => ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
}

/**
 * Catches unexpected rendering exceptions (such as malformed decrypted data) so
 * the application degrades to a recovery screen instead of blank-screening.
 */
export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      error: error instanceof Error ? error : new Error('An unexpected error occurred.'),
    }
  }

  componentDidCatch(_error: unknown, _info: ErrorInfo) {
    // Error state is surfaced via the recovery UI; avoid logging decrypted secrets.
  }

  private handleReset = () => {
    this.setState({ error: null })
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    if (this.props.fallback) {
      return this.props.fallback({ error, reset: this.handleReset })
    }

    return (
      <div
        role="alert"
        className="flex min-h-[320px] flex-col items-center justify-center gap-4 px-6 py-14 text-center"
      >
        <span className="rounded-card bg-background text-danger inline-flex size-12 items-center justify-center border">
          <IconAlertTriangle className="size-5" aria-hidden />
        </span>
        <div className="flex max-w-[44ch] flex-col gap-1">
          <p className="text-[15px] font-semibold text-balance">Something went wrong</p>
          <p className="text-muted-foreground text-[13px] text-balance">
            This view ran into an unexpected error. Your vault data was not modified. Try again or
            reload the page.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="sm" onClick={this.handleReset}>
            <IconRefresh />
            Try again
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (typeof window !== 'undefined') window.location.reload()
            }}
          >
            Reload page
          </Button>
        </div>
      </div>
    )
  }
}
