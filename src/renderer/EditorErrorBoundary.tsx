import { Component, type ErrorInfo, type ReactNode } from 'react';
import { captureRendererDiagnostic, type RendererDiagnostic } from '../common/renderer-diagnostic';

interface State { failed: boolean; attempt: number; diagnostic?: RendererDiagnostic; copying: boolean; copyStatus?: string }

export class EditorErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false, attempt: 0, copying: false };
  private mounted = false;
  private globalFailurePending = false;
  private retryButton: HTMLButtonElement | null = null;

  static getDerivedStateFromError(): Partial<State> { return { failed: true }; }

  componentDidMount() {
    this.mounted = true;
    window.addEventListener('error', this.windowError);
    window.addEventListener('unhandledrejection', this.unhandledRejection);
  }
  componentWillUnmount() {
    this.mounted = false;
    window.removeEventListener('error', this.windowError);
    window.removeEventListener('unhandledrejection', this.unhandledRejection);
  }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    this.setState({ diagnostic: captureRendererDiagnostic(error, info.componentStack), copying: false, copyStatus: undefined });
    this.retryButton?.focus();
  }

  private retry = () => {
    this.globalFailurePending = false;
    this.setState(state => ({ failed: false, attempt: state.attempt + 1, diagnostic: undefined, copying: false, copyStatus: undefined }));
  };

  private windowError = (event: ErrorEvent) => {
    if (!(event instanceof ErrorEvent)) return;
    let error: unknown; try { error = event.error; } catch { /* Keep hostile event payloads out of recovery. */ }
    this.globalFailure(error, 'window-error');
  };

  private unhandledRejection = (event: PromiseRejectionEvent) => {
    let reason: unknown; try { reason = event.reason; } catch { /* Keep hostile event payloads out of recovery. */ }
    this.globalFailure(reason, 'unhandled-rejection');
  };

  private globalFailure(error: unknown, failureSource: NonNullable<RendererDiagnostic['failureSource']>) {
    if (!this.mounted || this.state.failed || this.globalFailurePending) return;
    this.globalFailurePending = true;
    this.setState({ failed: true, diagnostic: captureRendererDiagnostic(error, undefined, failureSource), copying: false, copyStatus: undefined }, () => this.retryButton?.focus());
  }

  private copy = async () => {
    const diagnostic = this.state.diagnostic;
    if (!diagnostic || this.state.copying) return;
    this.setState({ copying: true, copyStatus: undefined });
    let copyStatus: string;
    try {
      const result = await window.aimuse.copyRendererDiagnostic(diagnostic);
      copyStatus = result.ok ? 'Diagnostics copied.' : 'Cannot copy diagnostics. Try again.';
    } catch { copyStatus = 'Cannot copy diagnostics. Try again.'; }
    // A pending write cannot be recalled, but must not alter a later recovery screen.
    if (this.mounted && this.state.diagnostic === diagnostic) this.setState({ copying: false, copyStatus });
  };

  render() {
    if (!this.state.failed) return <div key={this.state.attempt} className="editor-recovery-host">{this.props.children}</div>;
    return <main className="editor-recovery" aria-labelledby="editor-recovery-title">
      <h1 id="editor-recovery-title">The editor encountered a problem</h1>
      <p>Retry reconnects the editor to your project in the engine. Reload restarts the editor page.</p>
      <p>Playback and agent work may still be running.</p>
      <div className="editor-recovery-actions">
        <button ref={button => { this.retryButton = button; }} onClick={this.retry}>Retry editor</button>
        <button disabled={!this.state.diagnostic || this.state.copying} onClick={() => void this.copy()}>{this.state.copying ? 'Copying diagnostics…' : 'Copy diagnostics'}</button>
        <button onClick={() => window.location.reload()}>Reload editor</button>
      </div>
      <p className="editor-recovery-privacy">Diagnostics include the app version, error category and affected views. They exclude project content, paths and error messages.</p>
      <p role="status" aria-live="polite">{this.state.copyStatus}</p>
    </main>;
  }
}
