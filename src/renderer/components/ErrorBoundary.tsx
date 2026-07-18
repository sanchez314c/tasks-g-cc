import { Component, type ReactNode, type ErrorInfo } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  showStack: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null, showStack: false };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ErrorBoundary] Uncaught error:', error, info.componentStack);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleResetCache = (): void => {
    this.setState({ hasError: false, error: null, showStack: false });
  };

  private toggleStack = (): void => {
    this.setState((prev) => ({ showStack: !prev.showStack }));
  };

  render(): ReactNode {
    if (this.state.hasError) {
      const { error, showStack } = this.state;

      return (
        <div
          className="error-boundary-overlay"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(10, 11, 14, 0.96)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 'var(--z-error-boundary)',
            fontFamily: 'var(--font-family)',
          }}
        >
          <div
            className="error-boundary-card"
            style={{
              background: 'var(--gradient-card)',
              border: '1px solid var(--error)',
              borderRadius: '12px',
              padding: 'var(--space-16)',
              maxWidth: '480px',
              width: '90%',
              boxShadow: 'var(--shadow-xl)',
            }}
          >
            <h2
              style={{
                color: 'var(--error)',
                fontSize: 'var(--font-xl)',
                fontWeight: 'var(--font-weight-semibold)',
                margin: '0 0 var(--space-4) 0',
              }}
            >
              Something went wrong
            </h2>

            <p
              style={{
                color: 'var(--error)',
                fontSize: 'var(--font-base)',
                fontFamily: 'var(--font-mono)',
                margin: '0 0 var(--space-8) 0',
                wordBreak: 'break-word',
              }}
            >
              {error?.message ?? 'Unknown error'}
            </p>

            {error?.stack !== undefined && (
              <>
                <button
                  onClick={this.toggleStack}
                  type="button"
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-muted)',
                    fontSize: 'var(--font-sm)',
                    cursor: 'pointer',
                    padding: '0',
                    marginBottom: 'var(--space-4)',
                    textDecoration: 'underline',
                  }}
                >
                  {showStack ? 'Hide' : 'Show'} stack trace
                </button>

                {showStack && (
                  <pre
                    style={{
                      color: 'var(--text-dim)',
                      fontSize: 'var(--font-xs)',
                      fontFamily: 'var(--font-mono)',
                      background: 'var(--bg-void)',
                      borderRadius: 'var(--radius-sm)',
                      padding: 'var(--space-6)',
                      margin: '0 0 var(--space-8) 0',
                      overflow: 'auto',
                      maxHeight: '200px',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-all',
                    }}
                  >
                    {error.stack}
                  </pre>
                )}
              </>
            )}

            <div
              style={{
                display: 'flex',
                gap: 'var(--space-4)',
                marginTop: 'var(--space-8)',
              }}
            >
              <button
                onClick={this.handleReload}
                type="button"
                style={{
                  flex: 1,
                  padding: 'var(--space-4) var(--space-8)',
                  background: 'var(--gradient-button)',
                  color: 'var(--text-inverse)',
                  border: 'none',
                  borderRadius: 'var(--radius-button)',
                  cursor: 'pointer',
                  fontWeight: 'var(--font-weight-medium)',
                  fontSize: 'var(--font-base)',
                }}
              >
                Reload
              </button>
              <button
                onClick={this.handleResetCache}
                type="button"
                style={{
                  flex: 1,
                  padding: 'var(--space-4) var(--space-8)',
                  background: 'transparent',
                  color: 'var(--text-secondary)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-button)',
                  cursor: 'pointer',
                  fontWeight: 'var(--font-weight-medium)',
                  fontSize: 'var(--font-base)',
                }}
              >
                Reset Cache
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
