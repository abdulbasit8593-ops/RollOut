/**
 * The whole app as ONE mountable component. The standalone entry (main.tsx)
 * renders it with defaults; tests and future alternate backends can pass
 * their own StorageAdapter through the `storage` prop.
 */
import { useEffect, useRef } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { useApp } from "./state/appStore";
import { BOOT_STEPS, BootSplash, bootLabel } from "./BootSplash";
import { initApp } from "./state/controller";
import { registerCoreCommands } from "./commands/registerCore";
import { setStorage, type StorageAdapter } from "./storage/storage";
import { installKeyRouter } from "./shortcuts/router";
import { armCoreSurfaces } from "./shortcuts/coreSurfaces";
import { TopBar } from "./canvas/TopBar";
import { TabsBar } from "./canvas/TabsBar";
import { FlowCanvas } from "./canvas/FlowCanvas";
import { DockBar } from "./canvas/DockBar";
import { ZoomControls } from "./canvas/ZoomControls";
import { StatusBar } from "./canvas/StatusBar";
import { PluginOverlays, PluginPanels, PluginTabs } from "./canvas/PluginSurfaces";
import { activatePlugins, applyStoredTheme, pluginHost } from "./plugins/hostWiring";
import { discoverInstalledPlugins } from "./plugins/installedWiring";
import { startAgentBridge } from "./agent/wiring";
import { startWorkerBridge } from "./worker/wiring";
import "./state/historyWiring"; // Phase 12: finished runs + the action log persist from boot on
import { installLogBridge } from "./state/logBridge";
import { armPosterRepair } from "./media/repairPoster";
import { armMediaJobs } from "./media/mediaWiring";
import { installZoomGuard } from "./canvas/useGestures";
import { ShellBar } from "./shell/ShellBar";
import { ErrorBoundary } from "./shell/ErrorBoundary";
import { registerCorePlugins } from "./plugins/registerCore";
import { loadSettingsAndApply } from "./state/settingsWiring";
import { term } from "./plugins/terminal/store";
import { Toasts } from "./canvas/Toasts";
import { ContextMenu } from "./canvas/ContextMenu";
import { DialogHost } from "./ui/dialogs";
import { CanvasVeil } from "./canvas/CanvasVeil";
import { DebugHud } from "./debug/DebugHud";
import { Cheatsheet } from "./shortcuts/Cheatsheet";
import { CommandPalette } from "./commands/CommandPalette";
import { ProjectGate } from "./projects/ProjectGate";
import { ToolsRail } from "./canvas/ToolsRail";
import { LeftDock } from "./sidebar/LeftDock";
import { RenameBar } from "./canvas/RenameBar";
import { FullscreenOverlay } from "./media/Fullscreen";
import { useProjects } from "./projects/projectsStore";

export interface BrollCanvasAppProps {
  /** Optional storage override — test injection / future alternate backends. */
  storage?: StorageAdapter;
}

// FP3-2: everything that happens lands in the Terminal — commands, events, runs, plugins, settings, window errors
installLogBridge();
// the key router: ONE owner per key event, chosen by where the user is. Installed here, before React mounts, so its capture
// listener runs before any a component adds (Space over the canvas pans even while the strip under it has its own listener)
armCoreSurfaces();
installKeyRouter();
installZoomGuard(); // 2026-09-16: the WebView's zoom hotkeys are on (touchpad pinches need it on Windows) — the UI itself must never zoom
armPosterRepair(); // every canvas open: a ready video card whose poster is missing or empty gets its first frame decoded (2026-09-13)
armMediaJobs(); // the media scheduler's picture jobs + the idle thumbnail back-fill on every canvas open (media standard S3)

export default function BrollCanvasApp({ storage }: BrollCanvasAppProps) {
  const ready = useApp((s) => s.ready);
  const view = useApp((s) => s.view);
  const projectOpen = useProjects((s) => s.activeId !== null);
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return; // React StrictMode double-invokes effects in dev
    booted.current = true;
    if (storage) setStorage(storage);
    registerCoreCommands(); // the bus is the only door in (Phase 2)
    registerCorePlugins(pluginHost); // the core plugins declare themselves (Phase 7)
    document.getElementById("splash")?.remove(); // FP2-0: the static splash of index.html hands over to <BootSplash /> (same look) the moment React mounts
    void (async () => {
      // each step is contained (Phase 7 review): a blocked settings store or a failing plugin must never leave the app on the splash
      let stepIndex = 0;
      const step = async (name: string, fn: () => Promise<void> | void) => {
        useApp.getState().setBootStage({ label: bootLabel(name), index: stepIndex++, total: BOOT_STEPS.length });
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
      useApp.getState().setBootStage({ label: "Ready", index: BOOT_STEPS.length, total: BOOT_STEPS.length });
      useApp.getState().setReady(true); // initApp sets it too; this covers an initApp that threw
    })();
  }, [storage]);

  if (ready && !projectOpen) {
    return (
      <div className="app-shell">
        <TopBar />
        <div className="shell-main gate-host">
          <ProjectGate />
        </div>
        <PluginPanels slot="shell-bottom" /> {/* FP3-2: the Terminal drawer is there on the gate too */}
        <ShellBar />
        <CommandPalette />
        <Toasts />
        <DialogHost />
      </div>
    );
  }

  return (
    <ReactFlowProvider>
      <div className="app-shell">
        <DebugHud /> {/* 2026-09-18: the performance overlay (F8) */}
        <TopBar />
        <div className="view-host">
        {/* the canvas stays mounted under every tab and keeps its size: hidden = visibility, never display:none (a display
            flip sized every card 0 → real and React Flow re-measured them all on the way back) */}
        <div className={view === "canvas" ? "canvas-view" : "canvas-view is-hidden"}>
        <TabsBar />
        <div className="canvas-wrap" onContextMenu={(e) => e.preventDefault()}>
          <ErrorBoundary name="canvas">
          <LeftDock /> {/* FP1-4: the icon strip + one panel from the sidebarPanels registry (Navigator, Lines, Library, plugins') */}
          <div className="canvas-stage">
          <div className="canvas-stage-main" data-surface="canvas">
          <FlowCanvas />
          <CanvasVeil /> {/* 2026-09-20: the loading screen while a canvas opens */}
          {/* FP1-2: the Library editor no longer mounts on the canvas — the Inspector panel (canvas-right) shows the selection; the Library tab and the Documents embed still mount their own Editor */}
          <RenameBar />
          <DockBar />
          <ZoomControls /> {/* the zoom pill with the cursor tools (select · hand · zoom): canvas chrome nothing hides */}
          <StatusBar />
          </div>
          <PluginPanels slot="canvas-bottom" /> {/* 2026-09-16: the clip timeline (and any plugin's strip under the canvas) — the dock stays above it */}
          </div>
          <PluginPanels slot="canvas-right" /> {/* the Inspector (core) and any plugin's canvas-right panel (Phase 7) */}
          <ToolsRail host="canvas" />
          </ErrorBoundary>
        </div>
        </div>
        <ErrorBoundary name="tab">
          <PluginTabs /> {/* every non-canvas tab, from the registry (Phase 7) */}
        </ErrorBoundary>
        </div>
        <PluginOverlays /> {/* the prompt picker and every other overlay, mounted once (Phase 7) */}
        <FullscreenOverlay />
        <PluginPanels slot="shell-bottom" /> {/* FP3-2: the Terminal drawer — on every tab, above the shell bar */}
        <ShellBar />
      </div>
      <Cheatsheet />
      <CommandPalette />
      <Toasts />
      <ContextMenu />
      <DialogHost /> {/* 2026-09-17: the app's popups */}
      {!ready && <BootSplash />}
    </ReactFlowProvider>
  );
}
