/**
 * The Knowledge tab. Everything it shows is read through the same commands
 * an agent uses (`knowledge.list`, `knowledge.stats`, `check.list`), and every
 * button is a person's dispatch (`run` → source "ui"): Accept, Drop, Edit,
 * Import, packs and skill files. Five views — Inbox (proposals, newest first,
 * tick several), Lessons (the proposals made from a mark, a note or a failed
 * check), All records, Conflicts (rules that disagree, `ConflictsView`) and
 * Brands (brand packs and product truth, `BrandsView`) — a detail pane where
 * a person edits the title, text, kind, scope and binding (blanks are JSON
 * text, checked by the command against the rule kind) and reads how often a
 * rule fired and was broken, and a Checks section from the verify plugin.
 * The list windows in house past 200 rows (the Navigator's windower).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { dispatch } from "../../../kernel/commands/bus";
import { hasCommand, run } from "../../../commands/ui";
import { confirmDialog, promptDialog } from "../../../ui/dialogs";
import { isTauri } from "../../../platform/platform";
import { windowRows, WINDOW_THRESHOLD } from "../../../navigator/windower";
import { BINDINGS, RECORD_KINDS, RECORD_STATUSES, RULE_KINDS, SCOPE_LEVELS, type KnowledgeRecord, type Page } from "../../../kernel/protocol/harness";
import { scopeFromLine } from "../importers";
import { isLessonProposal } from "../lessons";
import { BrandsView } from "./BrandsView";
import { checkRows, type CheckRow } from "./checks";
import { ConflictsView } from "./ConflictsView";
import { pickOpenPath, pickSavePath } from "./paths";
import { KNOWLEDGE_CSS } from "./knowledgeCss";
import { setKnowledgeSearch } from "./searchHandle";
import { NO_FILTERS, useKnowledgeUi } from "./store";

const ROW_H = 44;
const PAGE = 500;

interface Stats {
  total: number;
  activeRules: number;
  guidanceOnly: number;
  byStatus: Record<string, number>;
  ruleCounts?: Record<string, { fired: number; broken: number }>;
}
type Counts = { fired: number; broken: number } | undefined;
const countsText = (c: Counts) => (c ? `fired ${c.fired} · broken ${c.broken}` : "");

async function readAll(): Promise<KnowledgeRecord[]> {
  const out: KnowledgeRecord[] = [];
  let offset = 0;
  for (;;) {
    const r = await dispatch("knowledge.list", { offset, limit: PAGE }, { source: "ui" });
    if (!r.ok) throw new Error(r.error.message);
    const page = r.value as Page<KnowledgeRecord>;
    out.push(...page.items);
    if (!page.next) return out;
    offset = page.next.offset;
  }
}

async function pickImportPath(): Promise<string | null> {
  if (isTauri) {
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const picked = await open({ multiple: false, title: "Import knowledge", filters: [{ name: "Rules or lessons", extensions: ["json", "md"] }] });
      if (typeof picked === "string") return picked;
      if (picked === null) return null;
    } catch {
      /* fall through to the path prompt */
    }
  }
  const typed = await promptDialog({ title: "Import knowledge", label: "Path of a rules.json or a lessons .md file", placeholder: "D:\\folder\\rules.json", okLabel: "Import" });
  return typed && typed.trim() ? typed.trim() : null;
}

const scopeText = (r: KnowledgeRecord) => (r.scope.level === "global" ? "global" : `${r.scope.level}${r.scope.target ? `: ${r.scope.target}` : ""}`);

function Detail({ record, editing, setEditing, counts }: { record: KnowledgeRecord; editing: boolean; setEditing(v: boolean): void; counts: Counts }) {
  const [title, setTitle] = useState(record.title);
  const [kind, setKind] = useState(record.kind);
  const [text, setText] = useState(record.text);
  const [level, setLevel] = useState(record.scope.level);
  const [target, setTarget] = useState(record.scope.target ?? "");
  const [bind, setBind] = useState<KnowledgeRecord["binding"]["kind"]>(record.binding.kind);
  const [ruleKind, setRuleKind] = useState(record.binding.ruleKind ?? "");
  const [blanks, setBlanks] = useState(JSON.stringify(record.binding.blanks ?? {}, null, 2));
  const [status, setStatus] = useState(record.status);
  const [fault, setFault] = useState("");
  useEffect(() => {
    setTitle(record.title);
    setKind(record.kind);
    setText(record.text);
    setLevel(record.scope.level);
    setTarget(record.scope.target ?? "");
    setBind(record.binding.kind);
    setRuleKind(record.binding.ruleKind ?? "");
    setBlanks(JSON.stringify(record.binding.blanks ?? {}, null, 2));
    setStatus(record.status);
    setFault("");
  }, [record]);

  const save = async () => {
    let parsed: unknown;
    try {
      parsed = blanks.trim() ? JSON.parse(blanks) : {};
    } catch (e) {
      setFault(`The blanks are not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    const r = await run("knowledge.update", {
      id: record.id,
      patch: {
        title,
        text,
        kind,
        scope: { level, ...(level !== "global" && target.trim() ? { target: target.trim() } : {}) },
        binding: { kind: bind, ...(ruleKind ? { ruleKind } : {}), blanks: parsed, ...(record.binding.stage ? { stage: record.binding.stage } : {}) },
        status,
      },
    });
    if (r.ok) {
      setFault("");
      setEditing(false);
    } else setFault(r.error.detail ? `${r.error.message} ${r.error.detail}` : r.error.message);
  };

  const when = (t?: number) => (t ? new Date(t).toLocaleString() : "—");
  return (
    <div className="kn-detail">
      {editing ? <input className="kn-in" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" /> : <h3>{record.title}</h3>}
      <div>
        <span className={`kn-tag ${record.status}`}>{record.status}</span>{" "}
        {editing ? (
          <select className="kn-sel" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Kind">
            {RECORD_KINDS.map((k) => <option key={k}>{k}</option>)}
          </select>
        ) : (
          <span className="kn-tag">{record.kind}</span>
        )}{" "}
        {record.date ? <span className="kn-tag">{record.date}</span> : null}
      </div>
      {editing ? <textarea className="kn-area" rows={6} value={text} onChange={(e) => setText(e.target.value)} aria-label="Text" /> : <div style={{ whiteSpace: "pre-wrap" }}>{record.text}</div>}
      {record.conflict ? <div className="kn-fault">Conflict: {record.conflict}</div> : null}
      {record.words.map((w, i) => (
        <blockquote className="kn-quote" key={i}>
          {w.quote}
          {w.date ? <small>{w.date}</small> : null}
        </blockquote>
      ))}
      <label>
        Scope
        {editing ? (
          <span className="row">
            <select className="kn-sel" value={level} onChange={(e) => setLevel(e.target.value as typeof level)}>
              {SCOPE_LEVELS.map((l) => <option key={l}>{l}</option>)}
            </select>
            <input className="kn-in" value={target} disabled={level === "global"} placeholder="target" onChange={(e) => setTarget(e.target.value)} />
          </span>
        ) : (
          <span style={{ color: "var(--text)" }}>{scopeText(record)}</span>
        )}
      </label>
      <label>
        Enforced by
        {editing ? (
          <>
            <span className="row">
              <select className="kn-sel" value={bind} onChange={(e) => setBind(e.target.value as typeof bind)}>
                {BINDINGS.map((b) => <option key={b}>{b}</option>)}
              </select>
              <select className="kn-sel" value={ruleKind} onChange={(e) => setRuleKind(e.target.value)}>
                <option value="">(no rule kind: a sentence)</option>
                {Object.entries(RULE_KINDS).map(([id, k]) => <option key={id} value={id}>{id} — {k.label}</option>)}
              </select>
            </span>
            <textarea className="kn-area" rows={4} value={blanks} onChange={(e) => setBlanks(e.target.value)} aria-label="Blanks (JSON)" />
          </>
        ) : (
          <span style={{ color: "var(--text)" }}>
            {record.binding.kind}
            {record.binding.ruleKind ? ` · ${record.binding.ruleKind} ${JSON.stringify(record.binding.blanks)}` : ""}
          </span>
        )}
      </label>
      {editing ? (
        <label>
          Status
          <select className="kn-sel" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            {RECORD_STATUSES.map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
      ) : null}
      <label>
        Source
        <span style={{ color: "var(--text)" }}>
          {[record.source.codes.join(", "), record.source.ref, record.source.file].filter(Boolean).join(" · ") || "—"}
        </span>
      </label>
      {record.kind === "rule" ? (
        <label>
          Fired / broken
          <span style={{ color: "var(--text)" }}>{counts ? `a plan check named it ${counts.fired} time${counts.fired === 1 ? "" : "s"} · a take failed a check bound to it ${counts.broken} time${counts.broken === 1 ? "" : "s"}` : "not counted yet"}</span>
        </label>
      ) : null}
      <label>
        Status history
        <span style={{ color: "var(--text)" }}>
          proposed {when(record.createdAt)} · accepted {when(record.acceptedAt)} · last changed {when(record.updatedAt)} · now {record.status}
        </span>
      </label>
      {fault ? <div className="kn-fault">{fault}</div> : null}
      <div className="row">
        {editing ? (
          <>
            <button className="kn-btn primary" onClick={() => void save()}>Save</button>
            <button className="kn-btn" onClick={() => setEditing(false)}>Cancel</button>
          </>
        ) : (
          <button className="kn-btn" onClick={() => setEditing(true)}>Edit</button>
        )}
      </div>
    </div>
  );
}

function Checks() {
  const version = useKnowledgeUi((s) => s.version);
  const [rows, setRows] = useState<CheckRow[] | "off" | null>(null);
  useEffect(() => {
    let live = true;
    if (!hasCommand("check.list")) {
      setRows("off");
      return;
    }
    void dispatch("check.list", {}, { source: "ui" }).then((r) => {
      if (live) setRows(r.ok ? checkRows(r.value) : "off");
    });
    return () => {
      live = false;
    };
  }, [version]);
  return (
    <section className="kn-checks">
      <h3>Checks</h3>
      {rows === null ? <div className="kn-note">Reading the checks…</div> : rows === "off" ? <div className="kn-note">The verify plugin is off.</div> : rows.length === 0 ? <div className="kn-note">No checks yet.</div> : rows.map((c) => (
        <div className="kn-check" key={c.id}>
          <b>{c.title}</b>
          <div>Does not cover: {c.notCovered.length ? c.notCovered.join("; ") : "nothing named"}</div>
          <div>{c.accuracy}</div>
          {c.lastTry ? <div>{c.lastTry}</div> : null}
        </div>
      ))}
    </section>
  );
}

export function KnowledgeView() {
  const version = useKnowledgeUi((s) => s.version);
  const mode = useKnowledgeUi((s) => s.mode);
  const filters = useKnowledgeUi((s) => s.filters);
  const checked = useKnowledgeUi((s) => s.checked);
  const focusId = useKnowledgeUi((s) => s.focusId);
  const { setMode, setFilters, setChecked, setFocus, setKeyTargets } = useKnowledgeUi.getState();
  const [records, setRecords] = useState<KnowledgeRecord[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(600);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [all, s] = await Promise.all([readAll(), dispatch("knowledge.stats", {}, { source: "ui" })]);
        if (!live) return;
        setRecords(all);
        setStats(s.ok ? (s.value as Stats) : null);
        setError("");
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (live) setLoaded(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [version]);

  const listMode = mode === "inbox" || mode === "lessons" || mode === "all";
  useEffect(() => {
    const el = searchRef.current; // only the list views have the search field
    setKnowledgeSearch(el);
    return () => setKnowledgeSearch(null, el);
  }, [listMode]);
  useEffect(() => {
    const el = listRef.current;
    if (el) setViewportH(el.clientHeight || 600);
  }, [loaded, listMode]);

  const shown = useMemo(() => {
    const q = filters.query.trim().toLowerCase();
    return records.filter(
      (r) =>
        (mode === "all" || (mode === "lessons" ? isLessonProposal(r) : r.status === "proposed")) &&
        (!filters.kind || r.kind === filters.kind) &&
        (!filters.status || r.status === filters.status) &&
        (!filters.level || r.scope.level === filters.level) &&
        (!filters.binding || r.binding.kind === filters.binding) &&
        (!q || `${r.title}\n${r.text}\n${r.source.codes.join(" ")}`.toLowerCase().includes(q)),
    );
  }, [records, mode, filters]);
  const focused = useMemo(() => records.find((r) => r.id === focusId) ?? null, [records, focusId]);
  const proposalIds = useMemo(() => new Set(records.filter((r) => r.status === "proposed").map((r) => r.id)), [records]);
  const lessonCount = useMemo(() => records.filter(isLessonProposal).length, [records]);
  const heldBack = useMemo(() => records.filter((r) => r.kind === "rule" && r.status === "conflict").length, [records]);
  const countsOf = (id: string): Counts => stats?.ruleCounts?.[id];

  // what the A / D keys act on: the ticked proposals, else the proposal in the detail pane — nothing outside the list views
  useEffect(() => {
    const ticked = checked.filter((id) => proposalIds.has(id));
    setKeyTargets(!listMode ? [] : ticked.length ? ticked : focusId && proposalIds.has(focusId) ? [focusId] : []);
  }, [checked, focusId, proposalIds, setKeyTargets, listMode]);
  useEffect(() => () => setKeyTargets([]), [setKeyTargets]);

  const targets = checked.filter((id) => proposalIds.has(id)).length ? checked.filter((id) => proposalIds.has(id)) : focusId && proposalIds.has(focusId) ? [focusId] : [];
  const toggle = useCallback((id: string) => setChecked(checked.includes(id) ? checked.filter((x) => x !== id) : [...checked, id]), [checked, setChecked]);

  const doImport = async () => {
    const path = await pickImportPath();
    if (!path) return;
    const r = await run("knowledge.import", { path });
    setMessage(r.ok ? `Imported: ${(r.value as { created: number }).created} new proposals, ${(r.value as { skipped: number }).skipped} skipped.` : "");
  };
  const doImportPack = async () => {
    const path = await pickOpenPath("Import a knowledge pack", "json", "Knowledge pack");
    if (!path) return;
    const r = await run("knowledge.importPack", { path });
    if (!r.ok) return setMessage("");
    const v = r.value as { created: number; skipped: number; bad: number; brandsCreated: string[]; brandsOffered: string[] };
    setMessage(`Pack read: ${v.created} rules proposed, ${v.skipped} already here, ${v.bad} unreadable · new brands: ${v.brandsCreated.join(", ") || "none"} · brands that exist here (only offered): ${v.brandsOffered.join(", ") || "none"}.`);
  };
  const doExportPack = async () => {
    const picked = await pickSavePath("Export a knowledge pack", "knowledge-pack.json", "json", "Knowledge pack");
    if (!picked) return;
    const r = await run("knowledge.exportPack", { path: picked.path, replace: picked.asked });
    const v = r.ok ? (r.value as { path: string; rules: number; brands: number }) : undefined;
    setMessage(v ? `Pack written: ${v.rules} active rules and ${v.brands} brands → ${v.path}` : "");
  };
  const doSkill = async () => {
    const line = await promptDialog({ title: "Write the rules as a skill file", label: "For which scope? global, or a level and its target (brand Acme, category broll …)", value: "global", okLabel: "Next" });
    if (!line || !line.trim()) return;
    const picked = await pickSavePath("Write the skill file", "SKILL.md", "md", "Skill file");
    if (!picked) return;
    const r = await run("knowledge.exportSkill", { path: picked.path, scope: scopeFromLine(line), replace: picked.asked });
    const v = r.ok ? (r.value as { path: string; name: string; rules: number }) : undefined;
    setMessage(v ? `Skill file ${v.name} written: ${v.rules} active rules → ${v.path}` : "");
  };
  const doAccept = async () => {
    if (targets.length === 0) return;
    await run("knowledge.accept", { ids: targets });
    setChecked([]);
  };
  const doDrop = async () => {
    if (targets.length === 0) return;
    const ok = await confirmDialog({ title: `Drop ${targets.length} record${targets.length === 1 ? "" : "s"}?`, message: "A dropped record stays in the list but no rule list includes it. Nothing is deleted.", okLabel: "Drop", danger: true });
    if (!ok) return;
    await run("knowledge.drop", { ids: targets });
    setChecked([]);
  };

  const windowed = shown.length > WINDOW_THRESHOLD;
  const w = windowed ? windowRows(shown.length, scrollTop, viewportH, ROW_H) : { start: 0, end: shown.length, padTop: 0, padBottom: 0 };

  return (
    <div className="kn" data-surface="knowledge.view">
      <style>{KNOWLEDGE_CSS}</style>
      <div className="kn-head">
        <h2>Knowledge</h2>
        <span className="kn-count">{stats ? `${stats.total} records · ${stats.activeRules} active rules · ${stats.guidanceOnly} have only guidance${heldBack ? ` · ${heldBack} held back by a conflict` : ""}` : "Reading the records…"}</span>
        <button className="kn-btn" onClick={() => void doImport()}>Import…</button>
        <button className="kn-btn" onClick={() => void doImportPack()}>Import pack…</button>
        <button className="kn-btn" onClick={() => void doExportPack()}>Export pack…</button>
        <button className="kn-btn" onClick={() => void doSkill()}>Skill file…</button>
      </div>
      {message ? <div className="kn-note">{message}</div> : null}
      <div className="kn-bar">
        <span className="kn-tabs">
          <button className={`kn-btn ${mode === "inbox" ? "on" : ""}`} onClick={() => setMode("inbox")}>Inbox ({proposalIds.size})</button>
          <button className={`kn-btn ${mode === "lessons" ? "on" : ""}`} onClick={() => setMode("lessons")} title="Proposals made from a redo note, a client note or a failed check">Lessons ({lessonCount})</button>
          <button className={`kn-btn ${mode === "all" ? "on" : ""}`} onClick={() => setMode("all")}>All records</button>
          <button className={`kn-btn ${mode === "conflicts" ? "on" : ""}`} onClick={() => setMode("conflicts")}>Conflicts{heldBack ? ` (${heldBack} held back)` : ""}</button>
          <button className={`kn-btn ${mode === "brands" ? "on" : ""}`} onClick={() => setMode("brands")}>Brands</button>
        </span>
        {listMode ? (
          <>
            <input ref={searchRef} className="kn-in" placeholder="Search ( / )" value={filters.query} onChange={(e) => setFilters({ query: e.target.value })} aria-label="Search" />
            <select className="kn-sel" value={filters.kind} onChange={(e) => setFilters({ kind: e.target.value as typeof filters.kind })} aria-label="Kind">
              <option value="">any kind</option>
              {RECORD_KINDS.map((k) => <option key={k}>{k}</option>)}
            </select>
            {mode === "all" ? (
              <select className="kn-sel" value={filters.status} onChange={(e) => setFilters({ status: e.target.value as typeof filters.status })} aria-label="Status">
                <option value="">any status</option>
                {RECORD_STATUSES.map((k) => <option key={k}>{k}</option>)}
              </select>
            ) : null}
            <select className="kn-sel" value={filters.level} onChange={(e) => setFilters({ level: e.target.value as typeof filters.level })} aria-label="Scope level">
              <option value="">any scope</option>
              {SCOPE_LEVELS.map((k) => <option key={k}>{k}</option>)}
            </select>
            <select className="kn-sel" value={filters.binding} onChange={(e) => setFilters({ binding: e.target.value as typeof filters.binding })} aria-label="Binding">
              <option value="">any binding</option>
              {BINDINGS.map((k) => <option key={k}>{k}</option>)}
            </select>
            <button className="kn-btn" onClick={() => setFilters(NO_FILTERS)}>Reset</button>
            <span style={{ flex: 1 }} />
            <button className="kn-btn primary" disabled={targets.length === 0} onClick={() => void doAccept()}>Accept{targets.length ? ` (${targets.length})` : ""}</button>
            <button className="kn-btn danger" disabled={targets.length === 0} onClick={() => void doDrop()}>Drop</button>
            <button className="kn-btn" disabled={!focused} onClick={() => setEditing(true)}>Edit</button>
          </>
        ) : null}
      </div>
      {mode === "conflicts" ? <ConflictsView /> : mode === "brands" ? <BrandsView /> : (
        <div className="kn-body">
          <div className="kn-list" ref={listRef} onScroll={(e) => { setScrollTop(e.currentTarget.scrollTop); setViewportH(e.currentTarget.clientHeight); }}>
            {error ? <div className="kn-empty kn-fault">{error}</div> : !loaded ? <div className="kn-empty">Reading the records…</div> : shown.length === 0 ? <div className="kn-empty">{mode === "inbox" ? "Nothing is waiting for you." : mode === "lessons" ? "No lesson is waiting: make one from a redo note, a client note or a failed check." : "No records match."}</div> : (
              <div style={{ paddingTop: w.padTop, paddingBottom: w.padBottom }}>
                {shown.slice(w.start, w.end).map((r) => (
                  <div key={r.id} className={`kn-row ${r.id === focusId ? "focus" : ""}`} onClick={() => { setFocus(r.id); setEditing(false); }}>
                    {r.status === "proposed" ? <input type="checkbox" checked={checked.includes(r.id)} onChange={() => toggle(r.id)} onClick={(e) => e.stopPropagation()} aria-label={`Select ${r.title}`} /> : <span style={{ width: 13 }} />}
                    <span className="kn-tag">{r.kind}</span>
                    <span className="t">{r.title}</span>
                    <span className="m">{scopeText(r)}</span>
                    <span className="kn-tag">{r.binding.kind}</span>
                    {countsOf(r.id) ? <span className="kn-tag" title="how often a plan check named it · how often a take failed a check bound to it">{countsText(countsOf(r.id))}</span> : null}
                    <span className={`kn-tag ${r.status}`}>{r.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          {focused ? <Detail record={focused} editing={editing} setEditing={setEditing} counts={countsOf(focused.id)} /> : <div className="kn-detail"><div className="kn-empty">Pick a record to read it.</div></div>}
        </div>
      )}
      <Checks />
    </div>
  );
}
