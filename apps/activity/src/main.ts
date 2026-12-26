import { Component, createElement } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.js";

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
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
          createElement("p", null, "Reload or rejoin the Activity to try again."),
        )
      : this.props.children;
  }
}

const root = document.getElementById("root");
if (root) createRoot(root).render(createElement(ErrorBoundary, null, createElement(App)));
