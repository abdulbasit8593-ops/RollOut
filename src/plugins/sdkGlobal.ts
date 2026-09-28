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
 * `status` / `live` / `progress` / `error`. The card media standard adds the
 * media layer itself: `CardPicture` (a stored picture at the tier its box
 * needs, decoded before it shows, over a colour), `CardMedia` (the picture,
 * or a sound's waveform, plus the clip on hover — pass `zoomAware: false`, an
 * `owner` of your own and a controlled `hovered` off the canvas), `CardWave`
 * (a persisted waveform), and the two ways to describe what they show:
 * `cardMediaOf(node)` for a canvas node, `cardMediaFrom(facts)` for anything
 * else. The needs behind them are the ones `ctx.media.usePicture` /
 * `usePeaks` declare. A theme-only plugin needs none of this. The object is
 * frozen — a plugin cannot swap the host's React from under the app.
 */
import * as React from "react";
import { useMediaUrl } from "../media/useMediaUrl";
import { useNodeStatus } from "../canvas/status/useNodeStatus";
import { CardPicture } from "../media/card/CardPicture";
import { CardMedia } from "../media/card/CardMedia";
import { CardWave } from "../media/card/CardWave";
import { cardMediaFrom, cardMediaOf } from "../media/card/cardMediaOf";

export interface BcvSdk {
  apiVersion: 1;
  React: typeof React;
  h: typeof React.createElement;
  Fragment: typeof React.Fragment;
  useMediaUrl: typeof useMediaUrl;
  useNodeStatus: typeof useNodeStatus;
  CardPicture: typeof CardPicture;
  CardMedia: typeof CardMedia;
  CardWave: typeof CardWave;
  cardMediaOf: typeof cardMediaOf;
  cardMediaFrom: typeof cardMediaFrom;
}

declare global {
  // eslint-disable-next-line no-var
  var BCV: BcvSdk | undefined;
}

export function installSdkGlobal(): void {
  if (globalThis.BCV) return;
  globalThis.BCV = Object.freeze({ apiVersion: 1 as const, React, h: React.createElement, Fragment: React.Fragment, useMediaUrl, useNodeStatus, CardPicture, CardMedia, CardWave, cardMediaOf, cardMediaFrom });
}
