import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource-variable/onest";
import "@fontsource-variable/golos-text";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./styles/tokens.css";
import "./styles/app.css";
import App from "./App";
import { useSettings } from "./store/settings";
import { applySettings } from "./lib/theme";
import { engine } from "./audio/engine";

function sync(s = useSettings.getState()) {
  applySettings(s);
  engine.setEq(s.eqGains, s.eqEnabled);
  engine.setSpeed(s.speed);
  engine.setFadeMs(s.smooth ? 320 : 0);
}

sync();
useSettings.subscribe((state) => sync(state));
if (typeof window !== "undefined" && window.matchMedia) {
  window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => sync());
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
