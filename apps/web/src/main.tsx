import { applyStoredTheme } from "@mdcz/views/shell";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { desktop } from "./desktop";
import { AppRouter } from "./router";
import "./styles.css";

applyStoredTheme();
// Dialogs portal to <body>, outside the frame below the title bar strip, so the strip's height lives on the root.
if (desktop?.customTitleBar) document.documentElement.style.setProperty("--titlebar-height", "2.25rem");

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Missing #root element");
}

createRoot(rootElement).render(
  <StrictMode>
    <AppRouter />
  </StrictMode>,
);
