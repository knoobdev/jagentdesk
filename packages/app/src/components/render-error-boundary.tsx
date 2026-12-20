import { Component, type ErrorInfo, type ReactNode } from "react";

interface RenderErrorBoundaryProps {
  children: ReactNode;
  /** A caught error is cleared when any of these values change, so new content renders. */
  resetKeys: readonly unknown[];
  /** The error state shown in place of the children. `retry` renders the children again. */
  renderError(error: string, retry: () => void): ReactNode;
  onError(error: unknown, componentStack: string | null | undefined): void;
}

interface RenderErrorBoundaryState {
  error: string | null;
}

/**
 * The panel's error text. A thrown `Error` with an empty message must not render as nothing —
 * the name and the first stack frame are the only lead the panel then offers.
 */
export function describeRenderError(error: unknown): string {
  if (error instanceof Error) {
    const stackLine = error.stack
      ?.split("\n")
      .slice(1)
      .map((line) => line.trim())
      .find(Boolean);
    const parts = [error.message, error.name !== "Error" ? error.name : null, stackLine].filter(
      (part): part is string => Boolean(part),
    );
    return parts.join(" · ") || "Unknown error";
  }
  return String(error);
}

/**
 * Keeps a render error inside one surface. Without it the error reaches the root boundary,
 * which replaces the whole app.
 */
export class RenderErrorBoundary extends Component<
  RenderErrorBoundaryProps,
  RenderErrorBoundaryState
> {
  state: RenderErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): RenderErrorBoundaryState {
    return { error: describeRenderError(error) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    this.props.onError(error, info.componentStack);
  }

  componentDidUpdate(previous: RenderErrorBoundaryProps): void {
    if (this.state.error !== null && resetKeysChanged(previous.resetKeys, this.props.resetKeys)) {
      this.retry();
    }
  }

  retry = (): void => {
    this.setState({ error: null });
  };

  render() {
    if (this.state.error !== null) return this.props.renderError(this.state.error, this.retry);
    return this.props.children;
  }
}

function resetKeysChanged(previous: readonly unknown[], next: readonly unknown[]): boolean {
  return previous.length !== next.length || previous.some((key, index) => key !== next[index]);
}
