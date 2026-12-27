import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(<App />);

// KLO93: register the installable-app service worker (network passthrough, no caching).
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js?v=import-replit-spa-fallback-2026-12-27").catch(() => undefined);
  });
}
