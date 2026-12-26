import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { App, ErrorBoundary } from "./app.js";

const root = document.getElementById("root");
if (root) createRoot(root).render(createElement(ErrorBoundary, null, createElement(App)));
