/**
 * The ONLY `<Handle>` renderer on the canvas (the node standard, S3 part 2 —
 * tests/nodeStandard.grep.test.ts refuses `<Handle` in any other card file).
 *
 * Every port sits where the pure geometry puts it (`portLayout` in
 * src/kernel/registry/nodeGeometry.ts): inline `left` / `top` from the SAME
 * numbers createNode turns into React Flow's `node.handles`, never a CSS
 * offset — so the dot the user drags from and the point an edge ends at are
 * one point, and React Flow never has to measure a handle.
 *
 * - Two classes only: `port-in` and `port-out` (+ state modifiers:
 *   `is-connected`, `is-filled`, `is-clickable`).
 * - The colour is the port's RESOLVED data type: a core type's `--port-<type>`
 *   token, else the data type manifest's colour, else `--port-default`.
 * - A GHOST port (`ui.ports[id].activeWhen` false) is declared (`node.handles`
 *   keeps its anchor) and mounts only while an edge USES it — an invisible,
 *   never-connectable anchor (`port-ghost`); an unused ghost is not mounted, so
 *   a still card stays within its DOM budget. A SYSTEM port (result edges,
 *   kernel-owned) likewise mounts only while an edge uses it, never
 *   connectable. Why every used handle must be in the DOM: React Flow's
 *   ResizeObserver re-measures a card each time it MOUNTS (with culling, each
 *   time it scrolls into view) and replaces the declared handle bounds with
 *   the DOM's — an edge whose handle is not in the DOM then vanishes. A
 *   placeholder's ports (an unknown type, I20: the handles its stored edges
 *   name) only anchor those edges — never connectable.
 * - A port with `ui.ports[id].click` dispatches that command on click (I18),
 *   with the node id in `nodeParam`; its caption shows on live cards only.
 * - A TILE (a card mounted at the low level of detail, NodeShell.tsx) draws
 *   `PortAnchors` instead: the same places, the same classes and the same
 *   `data-handleid` / `data-handlepos` React Flow's mount-time re-measure reads
 *   (`getHandleBounds` queries `.source` / `.target`), but plain elements —
 *   no `<Handle>` and so no React Flow store subscription per port. At that
 *   level every port is hidden (lod-low) and nothing connects; the anchors
 *   only give the re-measure the bounds the edges need. Panning a zoomed-out
 *   canvas mounts hundreds of tiles, and each Handle cost a component and a
 *   store selector that re-ran on every viewport frame.
 */
import { memo } from "react";
import { Handle, Position } from "@xyflow/react";
import type { NodeTypeManifest } from "../../kernel/protocol/manifests";
import type { PortUi } from "../../kernel/protocol/nodeUi";
import type { PortPlace, PortSide } from "../../kernel/registry/nodeGeometry";
import { getDataType } from "../../kernel/registry/dataTypes";
import type { HandleUse } from "../../state/canvasIndex";
import { run } from "../../commands/ui";
import { nodeIcon } from "./icons";
import { DEFAULT_TOKENS } from "../../theme/themes";

const SIDE: Record<PortSide, Position> = { top: Position.Top, left: Position.Left, right: Position.Right };

/** The CSS colour of a port of this (resolved) data type. */
export function portColor(dataType: string): string {
  const token = `--port-${dataType}`;
  if (Object.prototype.hasOwnProperty.call(DEFAULT_TOKENS, token)) return `var(${token})`;
  return getDataType(dataType)?.color ?? "var(--port-default)";
}

const used = (facts: readonly HandleUse[], p: PortPlace) => facts.some((h) => h.id === p.id && h.direction === p.direction);

/** a port's own classes (the `<Handle>` and the tile's anchor share them) */
function portClass(p: PortPlace, pu: PortUi | undefined, handlesUsed: readonly HandleUse[], inPorts: ReadonlySet<string>): string {
  return [
    p.direction === "in" ? "port-in" : "port-out",
    used(handlesUsed, p) ? "is-connected" : "",
    pu?.showFilled && p.direction === "in" && inPorts.has(p.id) ? "is-filled" : "",
    pu?.click && p.active ? "is-clickable" : "",
    p.active ? "" : "port-ghost",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Which places are mounted in the DOM: every active user port; a SYSTEM port or a GHOST only while an edge uses
 * it (an anchor React Flow's re-measure must find — never connectable); an unused ghost never.
 */
export function mountedPorts(places: readonly PortPlace[], handlesUsed: readonly HandleUse[] = []): PortPlace[] {
  return places.filter((p) => (p.active && !p.system) || used(handlesUsed, p));
}

export interface PortsProps {
  nodeId: string;
  places: readonly PortPlace[];
  /** the manifest's port presentation (captions, clicks, filled slots); undefined for a placeholder */
  manifest: NodeTypeManifest | undefined;
  handlesUsed: readonly HandleUse[];
  inPorts: ReadonlySet<string>;
  live: boolean;
}

function PortsInner({ nodeId, places, manifest, handlesUsed, inPorts, live }: PortsProps) {
  const ui: Record<string, PortUi> = manifest?.ui.ports ?? {};
  const labels = new Map(manifest?.ports.map((p) => [`${p.direction}:${p.id}`, p.label ?? p.id]) ?? []);
  return (
    <>
      {mountedPorts(places, handlesUsed).map((p) => {
        const pu = ui[p.id];
        const click = pu?.click;
        const cls = portClass(p, pu, handlesUsed, inPorts);
        const Mark = live && p.active && pu?.icon ? nodeIcon(pu.icon) : null;
        return (
          <Handle
            key={`${p.direction}:${p.id}`}
            id={p.id}
            type={p.direction === "in" ? "target" : "source"}
            position={SIDE[p.side]}
            className={cls}
            isConnectable={!p.system && p.active && !!manifest /* a placeholder's ports only anchor its stored edges: nothing connects to an unknown type (I20), nor to a ghost */}
            style={{ left: p.x, top: p.y, ["--port-c" as string]: portColor(p.dataType) }}
            title={labels.get(`${p.direction}:${p.id}`)}
            // only a click port replaces React Flow's own click (click-to-connect stays on every other port)
            {...(click && p.active
              ? {
                  onClick: (e: React.MouseEvent) => {
                    e.stopPropagation();
                    void run(click.command, { ...(click.params ?? {}), [click.nodeParam]: nodeId });
                  },
                }
              : {})}
          >
            {Mark ? <Mark className="port-ico" size={14} weight="fill" aria-hidden /> : live && p.active && pu?.caption ? <span className="port-cap">{pu.caption}</span> : null}
          </Handle>
        );
      })}
    </>
  );
}

export const Ports = memo(PortsInner);

export type PortAnchorsProps = Omit<PortsProps, "live">;

/**
 * A tile's ports: the places `Ports` would mount, as plain elements carrying what React Flow's re-measure reads
 * (`.source` / `.target`, `data-handleid`, `data-handlepos`, the box from the same CSS and inline left / top).
 */
function PortAnchorsInner({ nodeId, places, manifest, handlesUsed, inPorts }: PortAnchorsProps) {
  const ui: Record<string, PortUi> = manifest?.ui.ports ?? {};
  return (
    <>
      {mountedPorts(places, handlesUsed).map((p) => (
        <div
          key={`${p.direction}:${p.id}`}
          data-handleid={p.id}
          data-nodeid={nodeId}
          data-handlepos={SIDE[p.side]}
          className={`react-flow__handle react-flow__handle-${SIDE[p.side]} nodrag nopan ${p.direction === "in" ? "target" : "source"} ${portClass(p, ui[p.id], handlesUsed, inPorts)}`}
          style={{ left: p.x, top: p.y, ["--port-c" as string]: portColor(p.dataType) }}
        />
      ))}
    </>
  );
}

export const PortAnchors = memo(PortAnchorsInner);
