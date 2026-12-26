import { Component, createElement } from "react";
import type { ReactNode } from "react";

/** The scaffold deliberately exposes no board or authorization controls. */
export function App() {
  return createElement(
    "main",
    null,
    createElement("h1", null, "Guildboard"),
    createElement("p", { role: "status" }, "Not connected. The Activity is not ready yet."),
  );
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed
      ? createElement(
          "main",
          null,
          createElement("h1", null, "Guildboard unavailable"),
          createElement("p", { role: "alert" }, "Reload or rejoin the Activity to try again."),
        )
      : this.props.children;
  }
}
