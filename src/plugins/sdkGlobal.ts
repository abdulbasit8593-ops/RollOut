/**
 * The SDK global for installed plugin bundles (Phase 8, K9). A bundle is one
 * self-contained ES module imported from a blob: URL — a bare `import "react"`
 * cannot resolve there, and hooks only work when they come from the SAME React
 * instance the host mounted. So the app exposes exactly that instance once,
 * before any bundle loads:
 *
 *   const { React, h, Fragment, useMediaUrl } = globalThis.BCV;
 *   const MyTab = () => h("div", null, "hello");
 *
 * FP1-6 adds `useMediaUrl` (the media URL hook — the same function
 * `ctx.media.useUrl` hands core plugins), so a bundle's React code can show
 * media through the media plane. The node status standard adds
 * `useNodeStatus(nodeId, lastRun?, { hasMedia?, orphan? })` — one card's
 * status view (its live run from the kernel registry, else its `lastRun`),
 * re-rendering only when THAT node's run changes; draw it from the view's
 * `status` / `live` / `progress` / `error`. A theme-only plugin needs none of
 * this. The object is frozen — a plugin cannot swap the host's React from
 * under the app.
 */
import * as React from "react";
import { useMediaUrl } from "../media/useMediaUrl";
import { useNodeStatus } from "../canvas/status/useNodeStatus";

export interface BcvSdk {
  apiVersion: 1;
  React: typeof React;
  h: typeof React.createElement;
  Fragment: typeof React.Fragment;
  useMediaUrl: typeof useMediaUrl;
  useNodeStatus: typeof useNodeStatus;
}

declare global {
  // eslint-disable-next-line no-var
  var BCV: BcvSdk | undefined;
}

export function installSdkGlobal(): void {
  if (globalThis.BCV) return;
  globalThis.BCV = Object.freeze({ apiVersion: 1 as const, React, h: React.createElement, Fragment: React.Fragment, useMediaUrl, useNodeStatus });
}
