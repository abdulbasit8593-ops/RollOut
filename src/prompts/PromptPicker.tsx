/**
 * The prompt picker generators open from their toolbar. Text AND look side
 * by side: each row shows the prompt's example images at true 9:16
 * proportions next to its versions — click a version to drop its text into
 * the generator's prompt box.
 */
import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Film, Image as ImageIcon, Search, X } from "lucide-react";
import { useApp } from "../state/appStore";
import { canvasStore } from "../state/canvasStore";
import { usePosterUrl } from "../media/posterUrls";
import { usePrompts } from "./promptsStore";
import { coverImages, searchPrompts } from "./promptsCore";
import type { PromptEntry, PromptKind } from "./types";

function Cover({ blobKey }: { blobKey: string }) {
  const url = usePosterUrl(blobKey);
  return url ? <img src={url} alt="" loading="lazy" /> : <span className="pr-thumb-empty" />;
}

function Row({
  prompt,
  versionFilter,
  onPick,
}: {
  prompt: PromptEntry;
  versionFilter: string | null;
  onPick: (text: string) => void;
}) {
  const covers = coverImages(prompt, 3);
  const versions = versionFilter ? prompt.versions.filter((v) => v.name === versionFilter) : prompt.versions;
  if (versions.length === 0) return null;
  return (
    <div className="prp-row">
      <div className="prp-covers">
        {covers.length === 0 && <span className="pr-covers-empty">no images</span>}
        {covers.map((img) => (
          <span key={img.id} className="prp-cover">
            <Cover blobKey={img.blobKey} />
          </span>
        ))}
      </div>
      <div className="prp-body">
        <div className="prp-title">
          {prompt.kind === "video" ? <Film size={11} /> : <ImageIcon size={11} />}
          <span className="ell">{prompt.title}</span>
        </div>
        {versions.map((v) => (
          <button key={v.id} className="prp-version" title="Click to use this version" onClick={() => onPick(v.text)}>
            <em>{v.name}</em>
            <p>{v.text || "(empty)"}</p>
          </button>
        ))}
      </div>
    </div>
  );
}

export function PromptPicker() {
  const picker = useApp((s) => s.promptPicker);
  const prompts = usePrompts((s) => s.prompts);
  const init = usePrompts((s) => s.init);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"all" | PromptKind>("image");
  const [versionFilter, setVersionFilter] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!picker) return;
    void init();
    setQuery("");
    setVersionFilter(null);
    setKind(picker.kind); // generators open pre-filtered to their medium
    if (boxRef.current && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      gsap.fromTo(boxRef.current, { y: 16, opacity: 0, scale: 0.98 }, { y: 0, opacity: 1, scale: 1, duration: 0.18, ease: "power2.out" });
    }
  }, [picker]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!picker) return null;
  const close = () => useApp.getState().closePromptPicker();
  const list = searchPrompts(Object.values(prompts), { query, kind });
  // version-name filters: Human/Objects first, then the custom names in use
  const versionNames = [...new Set(Object.values(prompts).flatMap((p) => p.versions.map((v) => v.name)))]
    .sort((a, b) => {
      const rank = (n: string) => (n === "Human" ? 0 : n === "Objects" ? 1 : 2);
      return rank(a) - rank(b) || a.localeCompare(b);
    })
    .slice(0, 6);

  const pick = (text: string) => {
    if ("mp" in picker) {
      // route the picked prompt into a document's master prompt
      import("../docs/docsStore").then(({ useDocs }) =>
        useDocs.getState().patchMasterPrompt(picker.mp.docId, picker.mp.mpId, { text }),
      );
    } else {
      canvasStore.getState().updateNodeData(picker.genId, { prompt: text });
    }
    useApp.getState().toast("Prompt applied");
    close();
  };

  return (
    <div className="prp-overlay" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="prp-box" ref={boxRef}>
        <div className="prp-head">
          <Search size={13} />
          <input
            autoFocus
            className="meta-input grow"
            placeholder="Search prompts…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && close()}
          />
          {(["all", "image", "video"] as const).map((k) => (
            <button key={k} className={`facet-chip ${kind === k ? "on" : ""}`} onClick={() => setKind(k)}>
              {k === "all" ? "All" : k === "image" ? "Images" : "Videos"}
            </button>
          ))}
          {versionNames.length > 0 && <span className="pill-sep" />}
          {versionNames.map((name) => (
            <button
              key={name}
              className={`facet-chip cat ${versionFilter === name ? "on" : ""}`}
              title={`Only show the "${name}" version`}
              onClick={() => setVersionFilter(versionFilter === name ? null : name)}
            >
              {name}
            </button>
          ))}
          <button className="icon-btn" title="Close (Esc)" onClick={close}>
            <X size={14} />
          </button>
        </div>
        <div className="prp-list">
          {list.map((p) => (
            <Row key={p.id} prompt={p} versionFilter={versionFilter} onPick={pick} />
          ))}
          {list.length === 0 && (
            <div className="lib-empty">No prompts match — build your library in the Prompts tab.</div>
          )}
        </div>
      </div>
    </div>
  );
}
