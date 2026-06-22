import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";

import { Button } from "@/components/ui/button";

type Props = {
  children: ReactNode;
  /** When this value changes, the boundary resets (e.g. on route change). */
  resetKey?: unknown;
};

type State = {
  error: Error | null;
};

/**
 * Catches render-time errors in the page tree and shows a visible, actionable
 * message instead of silently white-screening the whole app. Without this, any
 * uncaught render error unmounts the entire React tree and the user sees a blank
 * page with no indication of what went wrong.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Surface the real error so it shows up in the browser console for debugging.
    console.error("Page render error:", error, info.componentStack);
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="flex min-h-[60vh] items-center justify-center p-6">
        <div className="w-full max-w-lg rounded-lg border border-destructive/40 bg-destructive/5 p-6 text-center">
          <AlertTriangle className="mx-auto mb-3 h-10 w-10 text-destructive" />
          <h2 className="mb-1 text-lg font-semibold">Something went wrong on this page</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            This page hit an unexpected error and couldn't finish loading. The rest
            of the app is still available from the navigation.
          </p>
          <pre className="mb-4 max-h-40 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-left text-xs text-muted-foreground">
            {error.message || String(error)}
          </pre>
          <Button onClick={() => window.location.reload()}>Reload page</Button>
        </div>
      </div>
    );
  }
}
