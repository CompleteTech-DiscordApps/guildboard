import { createElement } from "react";

/** The scaffold deliberately exposes no board or authorization controls. */
export function App() {
  return createElement(
    "main",
    null,
    createElement("h1", null, "Guildboard"),
    createElement("p", { role: "status" }, "Not connected. The Activity is not ready yet."),
  );
}
