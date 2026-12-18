/**
 * The Storyboard's filter bar: readable pill filters with counts (All ·
 * To review · Redo · Approved · In progress) and the search field (`/` focuses
 * it while mounted).
 */
import { useEffect, useRef } from "react";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlass";
import { FILTERS, type FilterCounts, type FilterId } from "./derive";
import { setFilter, setQuery, setSearchField } from "./storyboardStore";

const VISIBLE_FILTERS = FILTERS.filter((f) => f.id !== "flags");

export function FilterBar({ counts, filter, query }: { counts: FilterCounts; filter: FilterId; query: string }) {
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    setSearchField(el);
    return () => setSearchField(null, el);
  }, []);
  return (
    <div className="sb-filters">
      <div className="sb-filter-pills" role="tablist" aria-label="Filter slots">
        {VISIBLE_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={f.id === filter}
            className={`sb-filter${f.id === filter ? " on" : ""}`}
            data-filter={f.id}
            aria-pressed={f.id === filter}
            onClick={() => setFilter(f.id)}
          >
            <span>{f.label}</span>
            <em>{counts[f.id]}</em>
          </button>
        ))}
      </div>
      <span className="sb-grow" />
      <label className="sb-search-wrap">
        <MagnifyingGlassIcon size={14} />
        <input
          ref={ref}
          className="sb-search"
          type="search"
          placeholder="Search shots, dialogue, refs…"
          aria-label="Search the slots"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <kbd>/</kbd>
      </label>
    </div>
  );
}
