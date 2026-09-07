/**
 * A surface's safety net (FP3-2): a render error inside a tab or the canvas
 * used to blank the whole window with nothing in the log. The boundary
 * writes the error (message, stack, component stack) to the Terminal and
 * shows a small card with a "Reload this surface" button — the shell bar and
 * the Terminal stay up, so the crash can be read and copied.
 */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { term } from "../plugins/terminal/store";

interface Props {
  /** which surface, for the log line */
  name: string;
  children: ReactNode;
}
interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    term.error("app", `The ${this.props.name} crashed while rendering: ${error.message}`, `${error.stack ?? ""}\n\ncomponent stack:${info.componentStack ?? ""}`);
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="surface-crash" role="alert">
        <div className="surface-crash-title">The {this.props.name} crashed</div>
        <div className="surface-crash-msg">{this.state.error.message}</div>
        <div className="surface-crash-hint">The full stack is in the Terminal (bottom bar). Reloading the surface keeps your project.</div>
        <button className="panel-btn" onClick={() => this.setState({ error: null })}>
          Reload this surface
        </button>
      </div>
    );
  }
}
