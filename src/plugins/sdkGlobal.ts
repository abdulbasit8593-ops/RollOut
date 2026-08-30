/**
 * The SDK global for installed plugin bundles (Phase 8, K9). A bundle is one
 * self-contained ES module imported from a blob: URL — a bare `import "react"`
 * cannot resolve there, and hooks only work when they come from the SAME React
 * instance the host mounted. So the app exposes exactly that instance once,
 * before any bundle loads:
 *
 *   const { React, h, Fragment } = globalThis.BCV;
 *   const MyTab = () => h("div", null, "hello");
 *
 * A theme-only plugin needs none of this. The object is frozen — a plugin
 * cannot swap the host's React from under the app.
 */
import * as React from "react";

export interface BcvSdk {
  apiVersion: 1;
  React: typeof React;
  h: typeof React.createElement;
  Fragment: typeof React.Fragment;
}

declare global {
  // eslint-disable-next-line no-var
  var BCV: BcvSdk | undefined;
}

export function installSdkGlobal(): void {
  if (globalThis.BCV) return;
  globalThis.BCV = Object.freeze({ apiVersion: 1 as const, React, h: React.createElement, Fragment: React.Fragment });
}
