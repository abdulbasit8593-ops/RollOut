/**
 * Ctrl+K — the command palette. A fuzzy list of every registered command:
 * humans discover what agents will see, and the list is daily proof that
 * the registry is complete. Enter runs a parameter-less command; commands
 * that need parameters are listed (grayed badge) but not runnable here.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { LightningIcon } from "@phosphor-icons/react/dist/csr/Lightning";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlass";
import { commandBus } from "../kernel/commands/bus";
import { run } from "./ui";
import { useApp } from "../state/appStore";
import { fuzzyScore, paramsLess } from "./fuzzy";

interface Row {
  name: string;
  title: string;
  description: string;
  available: boolean;
  runnable: boolean;
}

function rows(): Row[] {
  return commandBus.listCommands().filter((d) => d.name !== "help.togglePalette").map((d) => ({
    name: d.name,
    title: d.title,
    description: d.description,
    available: commandBus.isAvailable(d.name),
    runnable: paramsLess(commandBus.getSpec(d.name)!.params),
  }));
}

export function CommandPalette() {
  const open = useApp((s) => s.paletteOpen);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const all = useMemo(() => (open ? rows() : []), [open]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setCursor(0);
    inputRef.current?.focus();
  }, [open]);

  if (!open) return null;
  const close = () => useApp.getState().togglePalette(false);

  const list = all
    .map((r) => ({ r, score: fuzzyScore(query, `${r.name} ${r.title}`) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.r.name.localeCompare(b.r.name))
    .slice(0, 12)
    .map((x) => x.r);
  const at = Math.min(cursor, Math.max(0, list.length - 1));

  const runRow = (r: Row) => {
    if (!r.runnable || !r.available) return;
    close();
    void run(r.name, {}); // toasts the short message when it fails
  };

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="palette" onClick={(e) => e.stopPropagation()}>
        <div className="palette-search">
          <MagnifyingGlassIcon size={15} />
          <input
            ref={inputRef}
            placeholder="Type a command… (Enter runs it, Esc closes)"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")) {
                e.preventDefault();
                close();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setCursor((c) => Math.min(c + 1, list.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setCursor((c) => Math.max(c - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (list[at]) runRow(list[at]);
              }
            }}
          />
        </div>
        <div className="palette-list">
          {list.map((r, i) => (
            <div
              key={r.name}
              className={`palette-row ${i === at ? "on" : ""} ${r.available ? "" : "off"}`}
              title={r.available ? r.description : `Not available now — ${r.description}`}
              onMouseEnter={() => setCursor(i)}
              onClick={() => runRow(r)}
            >
              <span className="palette-glyph">{r.runnable && r.available ? <LightningIcon size={12} weight="fill" /> : <LightningIcon size={12} />}</span>
              <span className="title">{r.title}</span>
              <span className="name">{r.name}</span>
              <span className="grow" />
              {!r.runnable && <span className="badge">needs parameters</span>}
              {!r.available && <span className="badge">unavailable</span>}
            </div>
          ))}
          {list.length === 0 && <div className="palette-empty">No command matches “{query}”.</div>}
        </div>
      </div>
    </div>
  );
}
