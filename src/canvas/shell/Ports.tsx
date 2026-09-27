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
 *   keeps its anchor, so an edge keeps drawing) but NOT mounted: nothing can
 *   connect to it, and a still card stays within its DOM budget. A SYSTEM
 *   port (result edges, kernel-owned) mounts only while an edge uses it, and
 *   is never connectable. A placeholder's ports (an unknown type, I20: the
 *   handles its stored edges name) only anchor those edges — never connectable.
 * - A port with `ui.ports[id].click` dispatches that command on click (I18),
 *   with the node id in `nodeParam`; its caption shows on live cards only.
 */
import { memo } from "react";
import { Handle, Position } from "@xyflow/react";
import type { NodeTypeManifest } from "../../kernel/protocol/manifests";
import type { PortUi } from "../../kernel/protocol/nodeUi";
import type { PortPlace, PortSide } from "../../kernel/registry/nodeGeometry";
import { getDataType } from "../../kernel/registry/dataTypes";
import type { HandleUse } from "../../state/canvasIndex";
import { run } from "../../commands/ui";
import { DEFAULT_TOKENS } from "../../theme/themes";

const SIDE: Record<PortSide, Position> = { top: Position.Top, left: Position.Left, right: Position.Right };

/** The CSS colour of a port of this (resolved) data type. */
export function portColor(dataType: string): string {
  const token = `--port-${dataType}`;
  if (Object.prototype.hasOwnProperty.call(DEFAULT_TOKENS, token)) return `var(${token})`;
  return getDataType(dataType)?.color ?? "var(--port-default)";
}

const used = (facts: readonly HandleUse[], p: PortPlace) => facts.some((h) => h.id === p.id && h.direction === p.direction);

/**
 * Which places are mounted in the DOM: every active user port; a SYSTEM port only while an edge uses it (the
 * dot where a result arrow attaches — never connectable); a ghost never (declared only, its anchor kept).
 */
export function mountedPorts(places: readonly PortPlace[], handlesUsed: readonly HandleUse[] = []): PortPlace[] {
  return places.filter((p) => p.active && (!p.system || used(handlesUsed, p)));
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
        const cls = [
          p.direction === "in" ? "port-in" : "port-out",
          used(handlesUsed, p) ? "is-connected" : "",
          pu?.showFilled && p.direction === "in" && inPorts.has(p.id) ? "is-filled" : "",
          click ? "is-clickable" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <Handle
            key={`${p.direction}:${p.id}`}
            id={p.id}
            type={p.direction === "in" ? "target" : "source"}
            position={SIDE[p.side]}
            className={cls}
            isConnectable={!p.system && !!manifest /* a placeholder's ports only anchor its stored edges: nothing connects to an unknown type (I20) */}
            style={{ left: p.x, top: p.y, ["--port-c" as string]: portColor(p.dataType) }}
            title={labels.get(`${p.direction}:${p.id}`)}
            // only a click port replaces React Flow's own click (click-to-connect stays on every other port)
            {...(click
              ? {
                  onClick: (e: React.MouseEvent) => {
                    e.stopPropagation();
                    void run(click.command, { ...(click.params ?? {}), [click.nodeParam]: nodeId });
                  },
                }
              : {})}
          >
            {live && pu?.caption ? <span className="port-cap">{pu.caption}</span> : null}
          </Handle>
        );
      })}
    </>
  );
}

export const Ports = memo(PortsInner);
