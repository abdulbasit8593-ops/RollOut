/**
 * The legacy frame (the node standard): how a node type from an INSTALLED
 * apiVersion-1 plugin renders now that the canvas has only the shell.
 * Such a manifest declares no `ui.size` / `ui.header`, and a bundle cannot
 * draw React Flow handles at all (the SDK global never exposed @xyflow), so
 * the frame gives its component what the shell gives every card:
 * - the BOX: the node's stored size, else UNKNOWN_BOX (240 x 132) — set
 *   inline, so React Flow measures exactly the box the ports are laid out on;
 *   the component draws inside it (the card clips);
 * - the RING: `.react-flow__node.selected > .ns::after`, like every card;
 * - the PORTS: the manifest's, from the same `portLayout` rule (Ports.tsx).
 * A deprecation line tells the Terminal once per type.
 *
 * `nodeTypesTable` (nodeComponents.ts) routes every registered type that does
 * not render on the shell here (rebuild step R removed the legacy component
 * route). Such a node carries no declared `handles`, so React Flow renders it
 * once to measure it (its forceInitialRender) before culling it like any card.
 */
import { memo, useMemo, type ComponentType } from "react";
import type { NodeProps } from "@xyflow/react";
import { portLayout } from "../../kernel/registry/nodeGeometry";
import { getNodeType } from "../../kernel/registry/nodeTypes";
import { useNodeFacts } from "../../state/useCanvasIndex";
import { log } from "../../plugins/terminal/store";
import { useNodeComponentsVersion } from "../nodeComponents";
import { shellBox } from "./NodeShell";
import { Ports } from "./Ports";

const narrated = new Set<string>();

function narrate(type: string): void {
  if (narrated.has(type)) return;
  narrated.add(type);
  log("canvas", `node type "${type}" declares no ui.size / ui.header (a plugin API version 1 card) — it renders in a legacy frame: the stored box, the ring and its manifest's ports`);
}

const framed = new WeakMap<ComponentType<NodeProps>, ComponentType<NodeProps>>();

/** The component inside the legacy frame (one wrapper per component). */
export function legacyFramed(component: ComponentType<NodeProps>): ComponentType<NodeProps> {
  const hit = framed.get(component);
  if (hit) return hit;
  const Inner = component;
  function LegacyFrame(p: NodeProps) {
    const version = useNodeComponentsVersion();
    const m = useMemo(() => (version >= 0 ? getNodeType(p.type) : undefined), [p.type, version]);
    const facts = useNodeFacts(p.id);
    const data = p.data as Record<string, unknown>;
    const box = useMemo(() => shellBox(undefined, data, p.width, p.height), [data, p.width, p.height]);
    const places = useMemo(() => (m ? portLayout(m, data, box) : []), [m, data, box]);
    narrate(p.type ?? "unknown");
    return (
      <div className="ns ns-legacy" style={{ width: box.w, height: box.h }}>
        <div className="ns-card">
          <Inner {...p} />
        </div>
        <Ports nodeId={p.id} places={places} manifest={m} handlesUsed={facts.handlesUsed} inPorts={facts.inPorts} live={p.selected} />
      </div>
    );
  }
  const out = memo(LegacyFrame) as unknown as ComponentType<NodeProps>;
  framed.set(component, out);
  return out;
}
