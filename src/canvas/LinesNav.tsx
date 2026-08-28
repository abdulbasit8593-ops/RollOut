/**
 * The canvas navigator: a right-docked, drag-resizable rail listing every
 * line (grouped under its hook/paragraph), every b-roll, and — under
 * "Other" — media on this canvas that belongs to no line at all. Clicking
 * navigates: same canvas → glide to the node; other canvas → switch, then
 * glide. Green dot = a take was picked (done); heart = a take is liked.
 * The width you drag it to is remembered per project.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Heart } from "lucide-react";
import { useApp } from "../state/appStore";
import { useCanvas, canvasStore } from "../state/canvasStore";
import { useDocs } from "../docs/docsStore";
import { useProjects } from "../projects/projectsStore";
import { getStorage } from "../storage/storage";
import { dispatch } from "../kernel/commands/bus";
import { getRf } from "./rfInstance";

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
  const here = canvasStore.getState().nodes.find((n) => (n.data as Record<string, unknown>)[key] === value);
  if (here) return centerOn(here.id);
  const suffix = key === "lineId" ? "UGC" : "B-Rolls";
  const metas = await getStorage().listCanvases();
  const meta = metas.find((m) => m.projectId === projectId && m.name === `${docName} · ${suffix}`);
  if (!meta) return useApp.getState().toast("Build the canvases first");
  useApp.getState().setPendingFocus({ key, value });
  await dispatch("workspace.switchCanvas", { canvasId: meta.id });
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

  // remembered width, per project
  const storageKey = `bcv:linesnav:${projectId ?? "none"}`;
  const [width, setWidth] = useState(() => Number(localStorage.getItem(storageKey)) || 264);
  useEffect(() => {
    setWidth(Number(localStorage.getItem(storageKey)) || 264);
  }, [storageKey]);
  const drag = useRef<{ x: number; w: number } | null>(null);

  // done/liked per stamp, from the LIVE canvas (primitive selector)
  const statusJoined = useCanvas((s) => {
    const stampByGen = new Map<string, string>();
    for (const n of s.nodes) {
      const d = n.data as { lineId?: string; markId?: string };
      const stamp = d.lineId ?? d.markId;
      if (stamp && (n.type === "videoGen" || n.type === "imageGen")) stampByGen.set(n.id, stamp);
    }
    const acc = new Map<string, { done: boolean; liked: boolean }>();
    for (const n of s.nodes) {
      const d = n.data as { genId?: string; picked?: boolean; liked?: boolean };
      if (!d.genId) continue;
      const stamp = stampByGen.get(d.genId);
      if (!stamp) continue;
      const cur = acc.get(stamp) ?? { done: false, liked: false };
      acc.set(stamp, { done: cur.done || !!d.picked, liked: cur.liked || !!d.liked });
    }
    return [...acc.entries()].map(([k, v]) => `${k}:${v.done ? 1 : 0}${v.liked ? 1 : 0}`).join(SEP);
  });
  const status = useMemo(() => {
    const map = new Map<string, { done: boolean; liked: boolean }>();
    if (statusJoined)
      for (const part of statusJoined.split(SEP)) {
        const [k, flags] = [part.slice(0, -3), part.slice(-2)];
        map.set(k, { done: flags[0] === "1", liked: flags[1] === "1" });
      }
    return map;
  }, [statusJoined]);

  // "Other": media on this canvas tied to no line/mark
  const otherJoined = useCanvas((s) => {
    const stampedGens = new Set(
      s.nodes.filter((n) => (n.data as { lineId?: string; markId?: string }).lineId || (n.data as { markId?: string }).markId).map((n) => n.id),
    );
    return s.nodes
      .filter((n) => {
        const d = n.data as { genId?: string; lineId?: string; markId?: string; name?: string };
        if (d.lineId || d.markId) return false;
        if (n.type === "asset") return true;
        if ((n.type === "genImage" || n.type === "genVideo") && (!d.genId || !stampedGens.has(d.genId))) return true;
        return false;
      })
      .map((n) => `${n.id}\u0001${(n.data as { name?: string }).name ?? n.type}`)
      .join(SEP);
  });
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
    <aside className="lines-nav" style={{ width }}>
      <div
        className="panel-resize"
        title="Drag to resize"
        onPointerDown={(e) => {
          e.preventDefault();
          drag.current = { x: e.clientX, w: width };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const w = Math.min(520, Math.max(200, drag.current.w + (e.clientX - drag.current.x)));
          setWidth(w);
          localStorage.setItem(storageKey, String(w));
        }}
        onPointerUp={(e) => {
          drag.current = null;
          (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        }}
      />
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
                <span className={`nav-clipdot ${b.hasClip || st?.done ? "done" : ""}`} />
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
    </aside>
  );
}
