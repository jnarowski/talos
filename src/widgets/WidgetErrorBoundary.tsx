import { Component, type ReactNode } from "react";

type Props = {
  /** Changing this (e.g. the widget's config) clears the error and retries. */
  resetKey: unknown;
  onError?: (error: Error) => void;
  children: ReactNode;
};

/** Contains a crashing widget so the rest of the monitor keeps working. */
export class WidgetErrorBoundary extends Component<Props, { error: Error | null; resetKey: unknown }> {
  state = { error: null as Error | null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: { error: Error | null; resetKey: unknown }) {
    return props.resetKey !== state.resetKey ? { error: null, resetKey: props.resetKey } : null;
  }

  componentDidCatch(error: Error) {
    this.props.onError?.(error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="widget-crash">
        <div>This widget crashed.</div>
        <code>{this.state.error.message}</code>
        <button onClick={() => this.setState({ error: null })}>Reload widget</button>
      </div>
    );
  }
}
