/**
 * The Storyboard's filter bar: one button per filter with its count — All ·
 * To review · Redo · Approved · In progress · Check flags — counted over the
 * rows the search matches, and the search field (`/` focuses it: the field
 * hands itself to the `plan.storyboard` surface while it is mounted). Every
 * word typed must appear in a row's id, words, idea, why, section, prompts or
 * references. Filters and the search are view state, not commands.
 */
import { useEffect, useRef } from "react";
import { FILTERS, type FilterCounts, type FilterId } from "./derive";
import { setFilter, setQuery, setSearchField } from "./storyboardStore";

export function FilterBar({ counts, filter, query }: { counts: FilterCounts; filter: FilterId; query: string }) {
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    setSearchField(el);
    return () => setSearchField(null, el);
  }, []);
  return (
    <div className="sb-filters">
      {FILTERS.map((f) => (
        <button key={f.id} type="button" className={`sb-filter${f.id === filter ? " on" : ""}`} data-filter={f.id} aria-pressed={f.id === filter} onClick={() => setFilter(f.id)}>
          {`${f.label} ${counts[f.id]}`}
        </button>
      ))}
      <span className="sb-grow" />
      <input ref={ref} className="sb-search" type="search" placeholder="Search ( / )" aria-label="Search the slots" value={query} onChange={(e) => setQuery(e.target.value)} />
    </div>
  );
}
