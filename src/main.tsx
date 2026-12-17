import "./lib/pdfPolyfills";
import { createRoot } from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import { registerSW } from "virtual:pwa-register";
import App from "./App.tsx";
import "./index.css";

if (!Capacitor.isNativePlatform()) {
  registerSW({ immediate: true });
}

// Guarded one-shot recovery if a lazy chunk 404s after a new PWA deploy (never loops!)
window.addEventListener("vite:preloadError", (event) => {
  const key = "smartnote_chunk_reload_ts";
  const last = Number(sessionStorage.getItem(key) || "0");
  if (Date.now() - last > 15000) {
    event.preventDefault();
    sessionStorage.setItem(key, String(Date.now()));
    window.location.reload();
  }
});

createRoot(document.getElementById("root")!).render(<App />);
