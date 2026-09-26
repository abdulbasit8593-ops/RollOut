/**
 * The Lines & B-Rolls navigator: lists every line (grouped under its
 * hook/paragraph), every b-roll, and — under "Other" — media on this canvas
 * that belongs to no line at all. Clicking navigates: same canvas → glide
 * to the node; other canvas → switch, then glide. Green dot = a take was
 * picked (done); heart = a take is liked. Since FP1-4 it is a panel of the
 * LEFT DOCK (`src/sidebar/LinesPanel.tsx`): the dock owns its width and
 * whether it is open.
 */
import { useEffect, useMemo, useState } from "react";
import type { Node } from "@xyflow/react";
import { Heart } from "lucide-react";
import { useApp } from "../state/appStore";
import { canvasStore } from "../state/canvasStore";
import { canvasIndex } from "../state/canvasIndex";
import { useStructureDerived } from "../state/useCanvasIndex";
import { useDocs } from "../docs/docsStore";
import { useProjects } from "../projects/projectsStore";
import { getStorage } from "../storage/storage";
import { dispatch } from "../kernel/commands/bus";
import { getRf } from "./rfInstance";
import { completenessOf, markComplete, parseIndex } from "../docs/completeness";

const SEP = "\u241E";

function centerOn(nodeId: string) {
  canvasStore.getState().mutate(
    (d) => ({ nodes: d.nodes.map((x) => ({ ...x, selected: x.id === nodeId })), edges: d.edges }),
    { snapshot: false },
  );
  requestAnimationFrame(() => {
    void getRf()?.fitView({ nodes: [{ id: nodeId }], duration: 420, maxZoom: 1, padding: 0.4 });
  });
}

/** Jump to the node stamped {key:value} — switching canvases if it lives on
 *  the document's UGC / B-Rolls canvas rather than the open one. */
async function jumpToStamp(key: "lineId" | "markId", value: string, docName: string, projectId: string | null) {
  const here = canvasIndex.current().nodes.find((n) => (n.data as Record<string, unknown>)[key] === value);
  if (here) return centerOn(here.id);
  const suffix = key === "lineId" ? "UGC" : "B-Rolls";
  const metas = await getStorage().listCanvases();
  const meta = metas.find((m) => m.projectId === projectId && m.name === `${docName} · ${suffix}`);
  if (!meta) return useApp.getState().toast("Build the canvases first");
  useApp.getState().setPendingFocus({ key, value });
  await dispatch("workspace.switchCanvas", { canvasId: meta.id });
}

/** "Other": media on this canvas tied to no line / mark — `id\u0001name` rows joined with SEP (a primitive, for useStructureDerived) */
function othersFold(nodes: readonly Node[]): string {
  const stampedGens = new Set(
    nodes.filter((n) => (n.data as { lineId?: string; markId?: string }).lineId || (n.data as { markId?: string }).markId).map((n) => n.id),
  );
  return nodes
    .filter((n) => {
      const d = n.data as { genId?: string; lineId?: string; markId?: string; name?: string };
      if (d.lineId || d.markId) return false;
      if (n.type === "asset") return true;
      if ((n.type === "genImage" || n.type === "genVideo") && (!d.genId || !stampedGens.has(d.genId))) return true;
      return false;
    })
    .map((n) => `${n.id}\u0001${(n.data as { name?: string }).name ?? n.type}`)
    .join(SEP);
}

export function LinesNav() {
  const projectId = useProjects((s) => s.activeId);
  // opening a project straight into the canvas must still know its script
  useEffect(() => {
    void useDocs.getState().init();
  }, [projectId]);
  const doc = useDocs((s) => {
    const id = Object.keys(s.docs).find((k) => s.docs[k].projectId === projectId);
    return id ? s.docs[id] : undefined;
  });
  const [tab, setTab] = useState<"lines" | "brolls" | "other">("lines");

  // done/liked per stamp, from the LIVE canvas — the completeness index, folded once per structure change (Phase 5, G10)
  const statusJoined = useStructureDerived(completenessOf, []);
  const status = useMemo(() => parseIndex(statusJoined), [statusJoined]);

  // "Other": media on this canvas tied to no line/mark
  const otherJoined = useStructureDerived(othersFold, []);
  const others = useMemo(
    () => (otherJoined ? otherJoined.split(SEP).map((p) => ({ id: p.split("\u0001")[0], name: p.split("\u0001")[1] })) : []),
    [otherJoined],
  );

  const groups = useMemo(() => {
    if (!doc) return [];
    let h = 0;
    let p = 0;
    return doc.groups.map((g) => ({
      id: g.id,
      label: g.kind === "hook" ? `H${++h}` : `P${++p}`,
      lines: g.lines,
    }));
  }, [doc]);

  const brolls = useMemo(() => {
    if (!doc) return [];
    const out: { markId: string; text: string; hasClip: boolean }[] = [];
    for (const g of doc.groups) for (const l of g.lines) for (const m of l.brolls) out.push({ markId: m.id, text: m.text, hasClip: !!m.clip });
    return out;
  }, [doc]);

  return (
    <div className="lines-nav">
      <div className="nav-tabs">
        <button className={tab === "lines" ? "on" : ""} onClick={() => setTab("lines")}>Lines</button>
        <button className={tab === "brolls" ? "on" : ""} onClick={() => setTab("brolls")}>B-Rolls</button>
        <button className={tab === "other" ? "on" : ""} onClick={() => setTab("other")}>Other <em>{others.length}</em></button>
      </div>
      <div className="lines-nav-body">
        {!doc && tab !== "other" && <div className="nav-note">No script in this project yet.</div>}
        {tab === "lines" &&
          groups.map((g) => (
            <div key={g.id}>
              <div className="nav-sub">{g.label}</div>
              {g.lines.map((line, i) => {
                const st = status.get(line.id);
                return (
                  <div key={line.id} className="nav-row deep" onClick={() => void jumpToStamp("lineId", line.id, doc!.name, projectId)}>
                    <span className="doc-idx">{`${g.label}-L${i + 1}`}</span>
                    <span className="ell nav-preview">{line.text}</span>
                    {st?.liked && <Heart size={11} className="nav-liked" fill="currentColor" />}
                    <span className={`nav-clipdot ${st?.done ? "done" : ""}`} title={st?.done ? "A take is picked — done" : "No take picked yet"} />
                  </div>
                );
              })}
            </div>
          ))}
        {tab === "brolls" &&
          brolls.map((b, i) => {
            const st = status.get(b.markId);
            return (
              <div key={b.markId} className="nav-row deep" onClick={() => void jumpToStamp("markId", b.markId, doc!.name, projectId)}>
                <span className="doc-broll-order">{i + 1}</span>
                <span className="ell nav-preview">{b.text}</span>
                {st?.liked && <Heart size={11} className="nav-liked" fill="currentColor" />}
                <span className={`nav-clipdot ${markComplete(status, b.markId, b.hasClip) ? "done" : ""}`} />
              </div>
            );
          })}
        {tab === "other" &&
          (others.length ? (
            others.map((o) => (
              <div key={o.id} className="nav-row deep" onClick={() => centerOn(o.id)}>
                <span className="ell nav-preview">{o.name}</span>
              </div>
            ))
          ) : (
            <div className="nav-note">Everything on this canvas belongs to a line or b-roll.</div>
          ))}
      </div>
    </div>
  );
}
