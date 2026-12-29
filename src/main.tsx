import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./App.css";
import "./i18n";
import { followGameModeSize } from "@/linux";
import { IS_LINUX } from "@/linux/platform";

// The browser menu (Back, Reload, Print...) makes no sense in the app. Text fields keep
// theirs for copy and paste; dev builds keep it for Inspect.
if (import.meta.env.PROD) {
  document.addEventListener("contextmenu", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target?.closest("input, textarea, [contenteditable='true']")) {
      event.preventDefault();
    }
  });
}

if (IS_LINUX) {
  followGameModeSize();
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
      {/* One provider for every tooltip: also lets the next tooltip open without the
          delay while moving between them */}
      <TooltipProvider delayDuration={200}>
          <App />
      </TooltipProvider>
  </React.StrictMode>,
);
