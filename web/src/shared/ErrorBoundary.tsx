/** Catches errors in a part of the page, so that the rest keeps working. */

import { Component } from "react";
import type { ReactNode } from "react";

type Props = { instead: (problem: string, tryAgain: () => void) => ReactNode; children: ReactNode };
type State = { problem?: string };

/** Shows something else in place of the broken part, with a way to try again. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = {};

  /** React calls this when something inside breaks. */
  static getDerivedStateFromError(error: unknown): State {
    return { problem: String(error) };
  }

  /** The normal content, or what to show when it broke. */
  render() {
    const { problem } = this.state;
    if (problem === undefined) return this.props.children;
    return this.props.instead(problem, () => this.setState({ problem: undefined }));
  }
}
