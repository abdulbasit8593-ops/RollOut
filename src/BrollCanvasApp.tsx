/**
 * The whole app as ONE mountable component. The standalone entry (main.tsx)
 * renders it with defaults; tests and future alternate backends can pass
 * their own StorageAdapter through the `storage` prop.
 */
import { useEffect, useRef } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { useApp } from "./state/appStore";
import { initApp } from "./state/controller";
import { registerCoreCommands } from "./commands/registerCore";
import { setStorage, type StorageAdapter } from "./storage/storage";
import { useShortcuts } from "./shortcuts/useShortcuts";
import { TopBar } from "./canvas/TopBar";
import { TabsBar } from "./canvas/TabsBar";
import { FlowCanvas } from "./canvas/FlowCanvas";
import { DockBar } from "./canvas/DockBar";
import { StatusBar } from "./canvas/StatusBar";
import { CanvasActions } from "./canvas/CanvasActions";
import { PluginOverlays, PluginPanels, PluginTabs } from "./canvas/PluginSurfaces";
import { activatePlugins, applyStoredTheme, pluginHost } from "./plugins/hostWiring";
import { discoverInstalledPlugins } from "./plugins/installedWiring";
import { startAgentBridge } from "./agent/wiring";
import { startWorkerBridge } from "./worker/wiring";
import "./state/historyWiring"; // Phase 12: finished runs + the action log persist from boot on
import { registerCorePlugins } from "./plugins/registerCore";
import { loadSettingsAndApply } from "./state/settingsWiring";
import { term } from "./plugins/terminal/store";
import { Toasts } from "./canvas/Toasts";
import { ContextMenu } from "./canvas/ContextMenu";
import { Cheatsheet } from "./shortcuts/Cheatsheet";
import { CommandPalette } from "./commands/CommandPalette";
import { ProjectGate } from "./projects/ProjectGate";
import { LinesNav } from "./canvas/LinesNav";
import { CanvasLibPanel, ToolsRail } from "./canvas/ToolsRail";
import { LeftRail } from "./canvas/LeftRail";
import { LibraryEditor } from "./library/LibraryView";
import { RenameBar } from "./canvas/RenameBar";
import { FullscreenOverlay } from "./media/Fullscreen";
import { useProjects } from "./projects/projectsStore";

export interface BrollCanvasAppProps {
  /** Optional storage override — test injection / future alternate backends. */
  storage?: StorageAdapter;
}

export default function BrollCanvasApp({ storage }: BrollCanvasAppProps) {
  const linesOpen = useApp((s) => s.linesOpen);
  const ready = useApp((s) => s.ready);
  const view = useApp((s) => s.view);
  const projectOpen = useProjects((s) => s.activeId !== null);
  useShortcuts();

  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return; // React StrictMode double-invokes effects in dev
    booted.current = true;
    if (storage) setStorage(storage);
    registerCoreCommands(); // the bus is the only door in (Phase 2)
    registerCorePlugins(pluginHost); // the core plugins declare themselves (Phase 7)
    void (async () => {
      // each step is contained (Phase 7 review): a blocked settings store or a failing plugin must never leave the app on "Loading canvas…"
      const step = async (name: string, fn: () => Promise<void> | void) => {
        try {
          await fn();
        } catch (e) {
          term.error("boot", `${name} failed — continuing with defaults: ${e instanceof Error ? e.message : String(e)}`, e instanceof Error ? e.stack : undefined);
          useApp.getState().toast(`Boot: ${name} failed — see the Terminal`);
        }
      };
      await step("settings", loadSettingsAndApply); // values in memory before anything can run (J15; the provider plugin applies its own config at activation)
      await step("theme", applyStoredTheme); // the remembered token map, before the boot overlay lifts
      await step("installed plugins", discoverInstalledPlugins); // <appData>/plugins discovered + registered behind consent (Phase 8, K15)
      await step("plugins", activatePlugins); // tabs, overlays, panels, commands — each activation contained by the host
      await step("app", initApp);
      await step("agent bridge", startAgentBridge); // Phase 10: the MCP gateway's webview half — last, so tools see a fully booted app
      await step("worker bridge", startWorkerBridge); // Phase 11: the OS-worker client (browser: no-op, the webview hashes itself)
      useApp.getState().setReady(true); // initApp sets it too; this covers an initApp that threw
    })();
  }, [storage]);

  if (ready && !projectOpen) {
    return (
      <>
        <ProjectGate />
        <CommandPalette />
        <Toasts />
      </>
    );
  }

  return (
    <ReactFlowProvider>
      <div className="app-shell">
        <TopBar />
        {view === "canvas" && <TabsBar />}
        <div className="canvas-wrap" style={view === "canvas" ? undefined : { display: "none" }} onContextMenu={(e) => e.preventDefault()}>
          <LeftRail />
          {linesOpen && <LinesNav />}
          <div className="canvas-stage">
          <FlowCanvas />
          <CanvasActions />
          {view === "canvas" && <LibraryEditor />} {/* the Library tab and the Documents embed mount their own Editor — one clip, one <video> (Phase 5, G7) */}
          <RenameBar />
          <DockBar />
          <StatusBar />
          </div>
          <CanvasLibPanel />
          <PluginPanels slot="canvas-right" /> {/* the Terminal panel is a plugin contribution (Phase 7) */}
          <ToolsRail host="canvas" />
        </div>
        <PluginTabs /> {/* every non-canvas tab, from the registry (Phase 7) */}
        <PluginOverlays /> {/* the prompt picker and every other overlay, mounted once (Phase 7) */}
        <FullscreenOverlay />
      </div>
      <Cheatsheet />
      <CommandPalette />
      <Toasts />
      <ContextMenu />
      {!ready && <div className="boot">Loading canvas…</div>}
    </ReactFlowProvider>
  );
}
