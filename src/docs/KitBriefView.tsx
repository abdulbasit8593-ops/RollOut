/**
 * Rich production kit view inside RollOut's Brief / Document tab.
 * Shows the script with highlighted spans + thinking/reference/frame inspector,
 * editable standing instructions, analysis overview, final edit status & clip
 * breakdown (including "not completed here" notices), revision comparison
 * notes, linked SceneScope reference videos, and scattered external paths.
 *
 * Markdown is rendered via `marked`'s lexer into React elements (zero innerHTML).
 * All styling uses RollOut's existing CSS theme tokens (`var(--...)`).
 */
import { createElement, Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { lexer, type Token, type Tokens } from "marked";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, FileText, Film, FolderOpen, GitCompare, Images, Info, Search, Sparkles, X } from "lucide-react";
import { toMediaSrc } from "../platform/platform";
import { run } from "../commands/ui";
import { useDocs } from "./docsStore";
import type { DocEntry, KitDocSpan, KitDocumentData, KitSpanPic } from "./types";

type KitSubTab = "script" | "instructions" | "overview" | "finalEdit" | "revisions" | "references";

const KIND_LABELS: Record<string, string> = {
  all: "All",
  broll: "B-rolls",
  hook: "Hooks",
  avatar: "Avatar",
  product: "Product",
  graphic: "Graphics",
};

const STATUS_LABELS: Record<string, string> = {
  idea: "Idea",
  planned: "Planned",
  frame: "Frame made",
  video: "Video made",
  approved: "Approved",
};

const HEAD_RE = /^\s*(#{1,3}\s.*|(hook|section|part)\s*\d+[a-z]?|main\s*body|body|cta|call to action|intro|outro|ending|close)\s*[-–—:]?\s*$/i;

function fmtTime(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return "—";
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r.toFixed(r < 10 && m === 0 ? 1 : 0).padStart(r < 10 && m === 0 ? 4 : 2, "0")}`;
}

function fmtDur(sec: number | null | undefined): string {
  if (!sec || !Number.isFinite(sec)) return "0:00";
  const m = Math.floor(sec / 60);
  const r = Math.round(sec - m * 60);
  return `${m}:${String(r).padStart(2, "0")}`;
}

/* -------------------------- safe markdown (no innerHTML) ------------------- */

const decode = (s: string): string =>
  s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");

function renderInline(tokens: Token[] | undefined, prefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  (tokens ?? []).forEach((t, i) => {
    const k = `${prefix}-${i}`;
    switch (t.type) {
      case "text": {
        const tt = t as Tokens.Text;
        out.push(tt.tokens?.length ? <Fragment key={k}>{renderInline(tt.tokens, k)}</Fragment> : <Fragment key={k}>{decode(tt.text)}</Fragment>);
        break;
      }
      case "escape":
        out.push(<Fragment key={k}>{(t as Tokens.Escape).text}</Fragment>);
        break;
      case "codespan":
        out.push(
          <code key={k} className="kit-code">
            {decode((t as Tokens.Codespan).text)}
          </code>,
        );
        break;
      case "strong":
        out.push(<strong key={k}>{renderInline((t as Tokens.Strong).tokens, k)}</strong>);
        break;
      case "em":
        out.push(<em key={k}>{renderInline((t as Tokens.Em).tokens, k)}</em>);
        break;
      case "del":
        out.push(<s key={k}>{renderInline((t as Tokens.Del).tokens, k)}</s>);
        break;
      case "br":
        out.push(<br key={k} />);
        break;
      case "link": {
        const lk = t as Tokens.Link;
        const safeHref = /^https?:\/\//i.test(lk.href) ? lk.href : undefined;
        out.push(
          safeHref ? (
            <a key={k} href={safeHref} target="_blank" rel="noreferrer" className="kit-link">
              {renderInline(lk.tokens, k)}
            </a>
          ) : (
            <span key={k}>{renderInline(lk.tokens, k)}</span>
          ),
        );
        break;
      }
      case "html":
        out.push(<Fragment key={k}>{decode((t as Tokens.HTML).text)}</Fragment>);
        break;
      default:
        out.push(<Fragment key={k}>{decode((t as { raw?: string }).raw ?? "")}</Fragment>);
    }
  });
  return out;
}

function renderBlocks(tokens: Token[], prefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  tokens.forEach((t, i) => {
    const k = `${prefix}-b${i}`;
    switch (t.type) {
      case "space":
      case "def":
        break;
      case "heading": {
        const h = t as Tokens.Heading;
        const tag = `h${Math.min(5, Math.max(2, h.depth + 1))}`;
        out.push(createElement(tag, { key: k, className: "kit-md-h" }, renderInline(h.tokens, k)));
        break;
      }
      case "paragraph":
        out.push(
          <p key={k} className="kit-md-p">
            {renderInline((t as Tokens.Paragraph).tokens, k)}
          </p>,
        );
        break;
      case "list": {
        const ls = t as Tokens.List;
        const Tag = ls.ordered ? "ol" : "ul";
        out.push(
          <Tag key={k} className="kit-md-list">
            {ls.items.map((it, j) => (
              <li key={`${k}-i${j}`}>{it.tokens ? renderBlocks(it.tokens, `${k}-i${j}`) : decode(it.text)}</li>
            ))}
          </Tag>,
        );
        break;
      }
      case "blockquote":
        out.push(
          <blockquote key={k} className="kit-md-quote">
            {renderBlocks((t as Tokens.Blockquote).tokens ?? [], k)}
          </blockquote>,
        );
        break;
      case "code":
        out.push(
          <pre key={k} className="kit-md-pre">
            <code>{(t as Tokens.Code).text}</code>
          </pre>,
        );
        break;
      case "table": {
        const tb = t as Tokens.Table;
        out.push(
          <div key={k} className="kit-table-wrap">
            <table className="kit-table">
              <thead>
                <tr>
                  {tb.header.map((c, j) => (
                    <th key={`${k}-h${j}`}>{renderInline(c.tokens, `${k}-h${j}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tb.rows.map((row, r) => (
                  <tr key={`${k}-r${r}`}>
                    {row.map((c, j) => (
                      <td key={`${k}-r${r}c${j}`}>{renderInline(c.tokens, `${k}-r${r}c${j}`)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        break;
      }
      case "hr":
        out.push(<hr key={k} className="kit-md-hr" />);
        break;
      default:
        if ("text" in t && typeof t.text === "string" && t.text.trim()) {
          out.push(
            <p key={k} className="kit-md-p">
              {decode(t.text)}
            </p>,
          );
        }
    }
  });
  return out;
}

function SafeMarkdown({ text }: { text: string }) {
  const nodes = useMemo(() => (text.trim() ? renderBlocks(lexer(text), "md") : []), [text]);
  if (!nodes.length) return null;
  return <div className="kit-md">{nodes}</div>;
}

/* ----------------------------- helpers ------------------------------------ */

function isVideoPath(p: string | null | undefined): boolean {
  return Boolean(p && /\.(mp4|mov|webm|m4v|mkv)$/i.test(p));
}

function openMedia(path: string, name: string): void {
  useDocs.getState().openPreview({ kind: isVideoPath(path) ? "video" : "image", src: toMediaSrc(path, false), name });
}

function PicGrid({ pics, emptyText }: { pics: KitSpanPic[]; emptyText: string }) {
  if (!pics.length) return <div className="kit-muted">{emptyText}</div>;
  return (
    <div className="kit-pics">
      {pics.map((p, i) => {
        const displayPath = p.thumbPath || p.absPath || "";
        const fullPath = p.absPath || p.thumbPath || "";
        const canOpen = Boolean(fullPath && p.exists !== false);
        const label = p.label || p.id || (p.mediaId ? p.mediaId.slice(0, 8) : `Item ${i + 1}`);
        return (
          <div key={`${p.id ?? p.mediaId ?? i}-${i}`} className={`kit-pic ${canOpen ? "" : "missing"}`}>
            {canOpen && !isVideoPath(displayPath) ? (
              <button type="button" className="kit-pic-btn" onClick={() => openMedia(fullPath, label)} title={fullPath}>
                <img src={toMediaSrc(displayPath, false)} alt={label} loading="lazy" />
              </button>
            ) : canOpen ? (
              <button type="button" className="kit-pic-btn kit-pic-vid" onClick={() => openMedia(fullPath, label)} title={fullPath}>
                <Film size={18} />
                <span>Video</span>
              </button>
            ) : (
              <div className="kit-pic-miss" title={p.relPath || p.mediaId || "Missing file"}>
                <AlertTriangle size={16} />
                <span>Missing</span>
              </div>
            )}
            <div className="kit-pic-cap" title={label}>
              {label}
            </div>
            {p.cleanAbsPath && (
              <button type="button" className="kit-mini-link" onClick={() => openMedia(p.cleanAbsPath!, `${label} (clean)`)}>
                Clean copy
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ----------------------------- sub-views ---------------------------------- */

interface PlacedSpan {
  span: KitDocSpan;
  s: number; // UTF-16 offset
  e: number; // UTF-16 offset
}

function locateSpansUtf16(script: string, spans: KitDocSpan[]): PlacedSpan[] {
  const out: PlacedSpan[] = [];
  const lower = script.toLowerCase();
  for (const sp of spans) {
    if (!sp.quote) continue;
    let s = -1;
    let e = -1;
    if (typeof sp.start === "number" && typeof sp.end === "number" && sp.start >= 0 && sp.end <= script.length && script.slice(sp.start, sp.end) === sp.quote) {
      s = sp.start;
      e = sp.end;
    } else {
      const want = typeof sp.start === "number" ? sp.start : 0;
      let best = -1;
      let bestDist = Infinity;
      let from = 0;
      for (;;) {
        const hit = script.indexOf(sp.quote, from);
        if (hit < 0) break;
        const d = Math.abs(hit - want);
        if (d < bestDist) {
          bestDist = d;
          best = hit;
        }
        from = hit + 1;
      }
      if (best < 0) {
        const hit = lower.indexOf(sp.quote.toLowerCase());
        if (hit >= 0) best = hit;
      }
      if (best >= 0) {
        s = best;
        e = best + sp.quote.length;
      }
    }
    if (s >= 0 && e > s) out.push({ span: sp, s, e });
  }
  return out.sort((a, b) => a.s - b.s || b.e - a.e);
}

function ScriptSubView({ kit }: { kit: KitDocumentData }) {
  const [kindFilter, setKindFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const script = useMemo(() => kit.script.replace(/\r\n?/g, "\n"), [kit.script]);
  const placed = useMemo(() => locateSpansUtf16(script, kit.spans), [script, kit.spans]);
  const placedIds = useMemo(() => new Set(placed.map((p) => p.span.id)), [placed]);
  const unplaced = useMemo(() => kit.spans.filter((s) => !placedIds.has(s.id)), [kit.spans, placedIds]);

  const kindCounts = useMemo(() => {
    const c: Record<string, number> = { all: kit.spans.length };
    for (const s of kit.spans) c[s.kind] = (c[s.kind] ?? 0) + 1;
    return c;
  }, [kit.spans]);

  const statusCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const s of kit.spans) c[s.status] = (c[s.status] ?? 0) + 1;
    return c;
  }, [kit.spans]);

  const selected = useMemo(() => kit.spans.find((s) => s.id === selectedId) ?? null, [kit.spans, selectedId]);

  const lines = useMemo(() => {
    const out: { s: number; e: number; text: string }[] = [];
    let pos = 0;
    for (const text of script.split("\n")) {
      out.push({ s: pos, e: pos + text.length, text });
      pos += text.length + 1;
    }
    return out;
  }, [script]);

  const q = query.trim().toLowerCase();
  const visible = (sp: KitDocSpan) => {
    if (kindFilter !== "all" && sp.kind !== kindFilter) return false;
    if (!q) return true;
    return `${sp.id} ${sp.title} ${sp.quote} ${sp.thinking}`.toLowerCase().includes(q);
  };

  return (
    <div className="kit-split">
      <div className="kit-script-col">
        <div className="kit-toolbar">
          <div className="kit-chips">
            {Object.entries(KIND_LABELS)
              .filter(([k]) => k === "all" || (kindCounts[k] ?? 0) > 0)
              .map(([k, label]) => (
                <button key={k} type="button" className={`facet-chip ${kindFilter === k ? "on" : ""}`} onClick={() => setKindFilter(k)}>
                  {label} <span className="kit-cnt">{kindCounts[k] ?? 0}</span>
                </button>
              ))}
          </div>
          <label className="kit-search">
            <Search size={12} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter spans or words…" />
          </label>
        </div>

        {(kit.scriptFile || kit.sourceNote || kit.statusNote) && (
          <div className="kit-note-line">
            {[kit.scriptFile, kit.sourceNote, kit.statusNote].filter(Boolean).join(" · ")}
          </div>
        )}
        {kit.problems.length > 0 && (
          <div className="kit-banner warn">
            <AlertTriangle size={14} /> {kit.problems.join(" · ")}
          </div>
        )}

        {!script.trim() ? (
          <div className="kit-banner info">
            <Info size={14} /> No script text was found in this kit.
          </div>
        ) : (
          <div className="kit-script-body">
            {lines.map((ln, li) => {
              if (!ln.text.trim()) return <div key={li} className="kit-gap" />;
              const on = placed.filter((p) => p.s < ln.e && p.e > ln.s);
              const isHead = HEAD_RE.test(ln.text);
              if (!on.length) {
                return (
                  <p key={li} className={`kit-para ${isHead ? "head" : ""}`}>
                    {ln.text}
                  </p>
                );
              }
              const cuts = new Set<number>([ln.s, ln.e]);
              for (const m of on) {
                cuts.add(Math.max(ln.s, m.s));
                cuts.add(Math.min(ln.e, m.e));
              }
              const pts = [...cuts].sort((a, b) => a - b);
              const segs: ReactNode[] = [];
              for (let i = 0; i < pts.length - 1; i++) {
                const a = pts[i]!;
                const b = pts[i + 1]!;
                if (b <= a) continue;
                const text = script.slice(a, b);
                const cov = on.filter((m) => m.s <= a && m.e >= b).sort((x, y) => x.e - x.s - (y.e - y.s));
                if (!cov.length) {
                  segs.push(<Fragment key={i}>{text}</Fragment>);
                  continue;
                }
                const top = cov[0]!.span;
                const active = cov.some((m) => m.span.id === selectedId);
                const shown = cov.some((m) => visible(m.span));
                segs.push(
                  <mark
                    key={i}
                    className={`kit-mark st-${top.status} ${active ? "sel" : ""} ${shown ? "" : "dim"}`}
                    title={`${top.id} · ${STATUS_LABELS[top.status] ?? top.status}${top.title ? ` — ${top.title}` : ""}`}
                    onClick={() => {
                      if (cov.length > 1 && selectedId) {
                        const idx = cov.findIndex((m) => m.span.id === selectedId);
                        setSelectedId(cov[(idx + 1) % cov.length]!.span.id);
                      } else {
                        setSelectedId(top.id);
                      }
                    }}
                  >
                    {text}
                  </mark>,
                );
              }
              return (
                <p key={li} className={`kit-para ${isHead ? "head" : ""}`}>
                  {segs}
                </p>
              );
            })}
          </div>
        )}

        {unplaced.length > 0 && (
          <div className="kit-unplaced">
            <div className="kit-subh">
              <AlertTriangle size={13} /> {unplaced.length} span{unplaced.length === 1 ? "" : "s"} not matched in the script text
            </div>
            <div className="kit-chips">
              {unplaced.map((sp) => (
                <button key={sp.id} type="button" className={`facet-chip ${selectedId === sp.id ? "on" : ""}`} onClick={() => setSelectedId(sp.id)}>
                  {sp.id}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <aside className="kit-insp">
        {selected ? (
          <>
            <div className="kit-insp-head">
              <strong>{selected.id}</strong>
              <span className="kit-pill">{KIND_LABELS[selected.kind] ?? selected.kind}</span>
              <span className={`kit-pill st-${selected.status}`}>{STATUS_LABELS[selected.status] ?? selected.status}</span>
              <span className="grow" />
              <button type="button" className="icon-btn" title="Back to summary" onClick={() => setSelectedId(null)}>
                <X size={13} />
              </button>
            </div>
            {selected.title && <h3 className="kit-insp-title">{selected.title}</h3>}
            {selected.quote && <blockquote className="kit-md-quote">“{selected.quote}”</blockquote>}
            {(selected.section || selected.scene !== undefined) && (
              <div className="kit-muted">
                {[selected.section ? `Section: ${selected.section}` : "", selected.scene !== undefined ? `Ref scene: ${selected.scene}` : ""].filter(Boolean).join(" · ")}
              </div>
            )}
            <section className="kit-insp-sec">
              <div className="kit-subh">Notes &amp; reasoning</div>
              {selected.thinking ? <SafeMarkdown text={selected.thinking} /> : <div className="kit-muted">No notes written for this span yet.</div>}
            </section>
            <section className="kit-insp-sec">
              <div className="kit-subh">Reference frames ({selected.refs.length})</div>
              <PicGrid pics={selected.refs} emptyText="No reference frames attached." />
            </section>
            <section className="kit-insp-sec">
              <div className="kit-subh">Frames / takes ({selected.frames.length})</div>
              <PicGrid pics={selected.frames} emptyText="No frames attached yet." />
            </section>
          </>
        ) : (
          <>
            <div className="kit-subh">Script summary</div>
            <div className="kit-tiles compact">
              <div className="kit-tile">
                <b>{kit.spans.length}</b>
                <span>Spans</span>
              </div>
              <div className="kit-tile">
                <b>{placed.length}</b>
                <span>Matched</span>
              </div>
              <div className="kit-tile">
                <b>{statusCounts.approved ?? 0}</b>
                <span>Approved</span>
              </div>
              <div className="kit-tile">
                <b>{kit.requests.filter((r) => r.status === "new").length}</b>
                <span>Open requests</span>
              </div>
            </div>
            <p className="kit-muted">Click any highlighted span in the script to view its notes, reference frames, and generated takes.</p>
            {kit.requests.length > 0 && (
              <section className="kit-insp-sec">
                <div className="kit-subh">B-roll requests ({kit.requests.length})</div>
                {kit.requests.map((r, i) => (
                  <div key={r.id ?? i} className="kit-card-row">
                    <div className="kit-row-top">
                      <strong>{r.id ?? `R${i + 1}`}</strong>
                      <span className="kit-pill">{r.status ?? "new"}</span>
                    </div>
                    {r.quote && <div className="kit-muted">“{r.quote}”</div>}
                    {r.note && <div>{r.note}</div>}
                    {r.answer && <div className="kit-muted">Answer: {r.answer}</div>}
                  </div>
                ))}
              </section>
            )}
          </>
        )}
      </aside>
    </div>
  );
}

function InstructionsSubView({ doc, kit }: { doc: DocEntry; kit: KitDocumentData }) {
  const [draft, setDraft] = useState(kit.instructions);
  const [savedLabel, setSavedLabel] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => setDraft(kit.instructions), [doc.id, kit.instructions]);

  const commit = (text: string) => {
    void run("docs.updateKitInstructions", { docId: doc.id, text }).then((r) => {
      setSavedLabel(r.ok ? `Saved at ${new Date().toLocaleTimeString()}` : r.error.message);
    });
  };

  return (
    <div className="kit-pane">
      <div className="kit-row-top">
        <div className="kit-subh">Standing instructions</div>
        <span className="kit-muted">{savedLabel || "Imported from claude_instructions.md"}</span>
      </div>
      <textarea
        className="meta-input kit-instr-ta"
        value={draft}
        placeholder="Standing instructions for this project (style rules, product look, pacing, guardrails)…"
        onChange={(e) => {
          const next = e.target.value;
          setDraft(next);
          setSavedLabel("Saving…");
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => commit(next), 500);
        }}
        onBlur={() => {
          if (timer.current) {
            clearTimeout(timer.current);
            timer.current = null;
          }
          if (draft !== kit.instructions) commit(draft);
        }}
      />
    </div>
  );
}

function OverviewSubView({ kit }: { kit: KitDocumentData }) {
  const { analysis } = kit;
  return (
    <div className="kit-pane">
      <h2 className="kit-title">{analysis.title || kit.title}</h2>
      <div className="kit-muted">
        {[kit.categoryLabel || kit.category, kit.brand ?? "", kit.aspect, kit.isPractice ? "Practice / test kit" : ""].filter(Boolean).join(" · ")}
      </div>
      {analysis.takeaway && <p className="kit-takeaway">{analysis.takeaway}</p>}
      {analysis.tiles.length > 0 && (
        <div className="kit-tiles">
          {analysis.tiles.map((t, i) => (
            <div key={i} className="kit-tile">
              <b>{t.value ?? "—"}</b>
              <span>{t.label ?? ""}</span>
            </div>
          ))}
        </div>
      )}
      {analysis.markdown ? (
        <SafeMarkdown text={analysis.markdown} />
      ) : (
        <div className="kit-banner info">
          No analysis document (<code className="kit-code">analysis.md</code>) was present in this kit.
        </div>
      )}
    </div>
  );
}

function FinalEditSubView({ kit }: { kit: KitDocumentData }) {
  const fe = kit.finalEdit;
  const c = fe.counts;
  return (
    <div className="kit-pane">
      {fe.notCompletedHere && (
        <div className="kit-banner warn">
          <AlertTriangle size={15} />
          <div>
            <strong>Final edit not completed here.</strong> {fe.statusNote || "This project did not finish a rendered final edit in the source kit."}
            {fe.externalCut && (
              <div className="kit-path">
                External cut: {fe.externalCut} {fe.externalCutExists ? "(found)" : "(not found on disk)"}
              </div>
            )}
          </div>
        </div>
      )}

      {fe.cutExists && fe.cutAbsPath && (
        <div className="kit-banner ok">
          <CheckCircle2 size={15} />
          <div className="grow">
            <strong>Rendered cut available:</strong> <span className="kit-path">{fe.cutFile ?? fe.cutAbsPath}</span> ({fmtDur(fe.duration)})
          </div>
          <button type="button" className="panel-btn" onClick={() => openMedia(fe.cutAbsPath!, `${kit.title} · Final cut`)}>
            <Film size={13} /> Preview cut
          </button>
        </div>
      )}

      <div className="kit-tiles">
        <div className="kit-tile">
          <b>{fmtDur(fe.duration)}</b>
          <span>{fe.timing === "vo" ? "Voice-over cut" : "Planned duration"}</span>
        </div>
        <div className="kit-tile">
          <b>{c.shots ?? fe.shots.length}</b>
          <span>Total clips</span>
        </div>
        <div className="kit-tile">
          <b>{c.video ?? 0}</b>
          <span>Videos made</span>
        </div>
        <div className="kit-tile">
          <b>{c.frame ?? 0}</b>
          <span>Start frame only</span>
        </div>
        <div className="kit-tile">
          <b>{c.planned ?? 0}</b>
          <span>Not made yet</span>
        </div>
        <div className="kit-tile">
          <b>{fe.notes.length}</b>
          <span>Clip notes</span>
        </div>
      </div>

      {fe.shots.length === 0 ? (
        <div className="kit-muted">No clip rows on the Final edit timeline for this kit.</div>
      ) : (
        <div className="kit-table-wrap">
          <table className="kit-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Section</th>
                <th>Time</th>
                <th>State</th>
                <th>Words</th>
                <th>Visual / Idea</th>
                <th>Media</th>
              </tr>
            </thead>
            <tbody>
              {fe.shots.map((s) => {
                const media = s.videoAbsPath || s.frameAbsPath;
                return (
                  <tr key={s.id}>
                    <td>
                      <strong>{s.id}</strong>
                      {s.track === "broll" && <span className="kit-pill">B-roll</span>}
                    </td>
                    <td>{s.section || "—"}</td>
                    <td>
                      {fmtTime(s.t0)}–{fmtTime(s.t1)}
                    </td>
                    <td>
                      <span className={`kit-pill st-${s.state}`}>{s.blank ? "Blank" : s.state}</span>
                    </td>
                    <td>{s.words || "—"}</td>
                    <td>{s.idea || (s.reuse ? `Reuses ${s.reuse}` : "—")}</td>
                    <td>
                      {media ? (
                        <button type="button" className="kit-mini-link" onClick={() => openMedia(media, s.id)}>
                          {s.videoAbsPath ? "Play" : "View"}
                        </button>
                      ) : (
                        <span className="kit-muted">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function RevisionsSubView({ kit }: { kit: KitDocumentData }) {
  const tl = kit.timeline;
  const whole = tl.revisions.filter((r) => r.scope === "whole");
  const timed = tl.revisions.filter((r) => r.scope !== "whole");
  return (
    <div className="kit-pane">
      {tl.notCompletedHere && (
        <div className="kit-banner info">
          <Info size={15} />
          <div>
            <strong>No revision comparison completed here.</strong> {tl.statusNote || "No client revision round was tracked in this kit."}
          </div>
        </div>
      )}
      {!tl.notCompletedHere && tl.statusNote && <div className="kit-note-line">{tl.statusNote}</div>}

      {tl.versions.length > 0 && (
        <section className="kit-insp-sec">
          <div className="kit-subh">Review versions ({tl.versions.length})</div>
          <div className="kit-table-wrap">
            <table className="kit-table">
              <thead>
                <tr>
                  <th>Version</th>
                  <th>Role</th>
                  <th>Date</th>
                  <th>Duration</th>
                  <th>File</th>
                </tr>
              </thead>
              <tbody>
                {tl.versions.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <strong>{v.label}</strong>
                    </td>
                    <td>{v.role ?? "—"}</td>
                    <td>{v.date ?? "—"}</td>
                    <td>{fmtDur(v.duration)}</td>
                    <td>
                      {v.exists && v.absPath ? (
                        <button type="button" className="kit-mini-link" onClick={() => openMedia(v.absPath!, v.label)}>
                          Play video
                        </button>
                      ) : (
                        <span className="kit-muted">{v.video ? "Missing" : "None"}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {whole.length > 0 && (
        <section className="kit-insp-sec">
          <div className="kit-subh">Whole-video notes ({whole.length})</div>
          {whole.map((r) => (
            <div key={r.id} className="kit-card-row">
              <div className="kit-row-top">
                <strong>{r.n ?? r.id}</strong>
                <span className={`kit-pill st-${r.status}`}>{r.status}</span>
              </div>
              <div>{r.text}</div>
              {r.did && <div className="kit-muted">Changed: {r.did}</div>}
            </div>
          ))}
        </section>
      )}

      {timed.length > 0 && (
        <section className="kit-insp-sec">
          <div className="kit-subh">Timeline notes ({timed.length})</div>
          {timed.map((r) => (
            <div key={r.id} className="kit-card-row">
              <div className="kit-row-top">
                <strong>{r.n ?? r.id}</strong>
                <span className="kit-muted">{r.label || fmtTime(r.t)}</span>
                <span className={`kit-pill st-${r.status}`}>{r.status}</span>
              </div>
              <div>{r.text}</div>
              {r.did && <div className="kit-muted">Changed: {r.did}</div>}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function ReferencesSubView({ kit }: { kit: KitDocumentData }) {
  const [openVid, setOpenVid] = useState<string | null>(null);
  return (
    <div className="kit-pane">
      {kit.scenes.error && (
        <div className="kit-banner warn">
          <AlertTriangle size={14} /> {kit.scenes.error}
        </div>
      )}

      <section className="kit-insp-sec">
        <div className="kit-subh">Linked reference videos ({kit.scenes.videos.length})</div>
        {kit.scenes.videos.length === 0 ? (
          <div className="kit-muted">No SceneScope reference video package is linked to this kit.</div>
        ) : (
          kit.scenes.videos.map((v) => {
            const expanded = openVid === v.id;
            return (
              <div key={v.id} className="kit-card-row">
                <div className="kit-row-top">
                  <button type="button" className="kit-expand" onClick={() => setOpenVid(expanded ? null : v.id)}>
                    {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <strong>{v.label}</strong>
                    <span>{v.title}</span>
                  </button>
                  <span className={`kit-pill st-${({ ready: "approved" } as Record<string, string>)[v.status] ?? "planned"}`}>{v.status}</span>
                  <span className="kit-muted">
                    {v.sceneCount} scenes · {fmtDur(v.duration)}
                  </span>
                  {v.sourceExists && v.sourceVideo && (
                    <button type="button" className="kit-mini-link" onClick={() => openMedia(v.sourceVideo!, v.title)}>
                      Play source
                    </button>
                  )}
                </div>
                {v.packageDir && <div className="kit-path">{v.packageDir}</div>}
                {expanded && v.scenes.length > 0 && (
                  <div className="kit-table-wrap">
                    <table className="kit-table">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Time</th>
                          <th>Kind</th>
                          <th>Captions</th>
                          <th>Description</th>
                        </tr>
                      </thead>
                      <tbody>
                        {v.scenes.slice(0, 250).map((s, i) => (
                          <tr key={s.n ?? i}>
                            <td>{s.n ?? i + 1}</td>
                            <td>
                              {fmtTime(s.start)}–{fmtTime(s.end)}
                            </td>
                            <td>{s.kind ?? "—"}</td>
                            <td>{s.text || "—"}</td>
                            <td>{s.description || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })
        )}
      </section>

      {kit.scenes.brollRefs.length > 0 && (
        <section className="kit-insp-sec">
          <div className="kit-subh">B-roll reference frames ({kit.scenes.brollRefs.length})</div>
          <PicGrid
            pics={kit.scenes.brollRefs.map((r) => ({ id: r.id, label: r.shows || r.family || r.id, absPath: r.absPath, exists: r.exists }))}
            emptyText="No b-roll reference frames."
          />
        </section>
      )}

      <section className="kit-insp-sec">
        <div className="kit-subh">
          Sources &amp; file health ({kit.stats.resolvedMedia}/{kit.stats.totalMedia} media resolved)
        </div>
        <div className="kit-card-row">
          <div className="kit-row-top">
            <strong>Source kit folder</strong>
            <FolderOpen size={13} />
          </div>
          <div className="kit-path">{kit.kitDir}</div>
          {kit.flowProjects.length > 0 && <div className="kit-muted">Source projects: {kit.flowProjects.join(", ")}</div>}
        </div>
        {kit.externalSources.length === 0 ? (
          <div className="kit-muted">No external folders or scattered files recorded for this kit.</div>
        ) : (
          <div className="kit-table-wrap">
            <table className="kit-table">
              <thead>
                <tr>
                  <th>Kind</th>
                  <th>Label</th>
                  <th>Status</th>
                  <th>Path</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {kit.externalSources.map((e, i) => (
                  <tr key={`${e.path}-${i}`}>
                    <td>
                      <span className="kit-pill">{e.kind}</span>
                    </td>
                    <td>{e.label}</td>
                    <td>
                      <span className={`kit-pill st-${e.exists ? "approved" : "planned"}`}>{e.exists ? "Found" : "Missing"}</span>
                    </td>
                    <td className="kit-path">{e.path}</td>
                    <td>{e.note || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

/* ----------------------------- root view ---------------------------------- */

export function KitBriefView({ doc, kit }: { doc: DocEntry; kit: KitDocumentData }) {
  const [sub, setSub] = useState<KitSubTab>("script");
  const tabs: { id: KitSubTab; label: string; icon: ReactNode; badge?: string | number }[] = [
    { id: "script", label: "Script", icon: <FileText size={12} />, badge: kit.spans.length },
    { id: "instructions", label: "Instructions", icon: <Sparkles size={12} /> },
    { id: "overview", label: "Overview", icon: <Info size={12} /> },
    {
      id: "finalEdit",
      label: "Final edit",
      icon: <Film size={12} />,
      badge: kit.finalEdit.notCompletedHere ? "!" : kit.finalEdit.shots.length,
    },
    { id: "revisions", label: "Revisions", icon: <GitCompare size={12} />, badge: kit.timeline.revisions.length || undefined },
    { id: "references", label: "References & sources", icon: <Images size={12} />, badge: kit.scenes.videos.length + kit.externalSources.length || undefined },
  ];

  return (
    <div className="kit-brief">
      <div className="kit-subtabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={sub === t.id} className={`facet-chip ${sub === t.id ? "on" : ""}`} onClick={() => setSub(t.id)}>
            {t.icon}
            <span>{t.label}</span>
            {t.badge !== undefined && <span className="kit-cnt">{t.badge}</span>}
          </button>
        ))}
      </div>
      {sub === "script" && <ScriptSubView kit={kit} />}
      {sub === "instructions" && <InstructionsSubView doc={doc} kit={kit} />}
      {sub === "overview" && <OverviewSubView kit={kit} />}
      {sub === "finalEdit" && <FinalEditSubView kit={kit} />}
      {sub === "revisions" && <RevisionsSubView kit={kit} />}
      {sub === "references" && <ReferencesSubView kit={kit} />}
    </div>
  );
}
