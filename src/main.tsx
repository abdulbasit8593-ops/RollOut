/**
 * Standalone entry point. Deliberately tiny: the whole app lives in
 * <BrollCanvasApp/> so it can be mounted by tests (or a future host shell)
 * with a different StorageAdapter.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@xyflow/react/dist/style.css";
import "./styles.css";

console.log("[boot] main.tsx", performance.now().toFixed(0), "ms");
window.addEventListener("error", (e) => console.error("[global-error]", e.message, e.filename, e.lineno));
window.addEventListener("unhandledrejection", (e) => console.error("[global-rejection]", e.reason));
import BrollCanvasApp from "./BrollCanvasApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrollCanvasApp />
  </StrictMode>,
);
