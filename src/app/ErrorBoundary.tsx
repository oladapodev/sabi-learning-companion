import { Component, type ReactNode } from 'react';
import { reportError } from '../lib/telemetry';

/**
 * Catches a crash in the page below it: reports it with its stack and the component path, and shows a plain
 * message with a way back instead of a blank screen.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    reportError(error, { source: 'react', handled: false, component: info.componentStack ?? undefined, props: { page: (location.hash || '#').slice(1, 40) || 'welcome' } });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="ax-page" role="alert" style={{ paddingTop: 96 }}>
        <h1 className="ax-hero-h">Something went wrong on this page.</h1>
        <p className="ax-p">Sabi has reported the problem. Your saved classes are safe.</p>
        <div className="ax-actions">
          <button type="button" className="ui-btn primary" onClick={() => location.reload()}>Load the page again</button>
          <button type="button" className="ui-btn" onClick={() => { location.hash = '#/'; location.reload(); }}>Go to Learn</button>
        </div>
      </div>
    );
  }
}
