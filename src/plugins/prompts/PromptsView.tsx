/**
 * The Prompts tab. The SIDEBAR is a visual index — covers first, words
 * second — because you hunt for an art style with your eyes, not by reading.
 * The main pane edits the selected prompt: title, image/video kind, named
 * VERSIONS ("Human" / "Objects" by default, double-click a chip to rename),
 * the prompt text with one-click copy, and a full-bleed 9:16 gallery of
 * example outputs. Double-click any image → it lands on the canvas;
 * the hover clipboard button copies it as PNG for outside tools.
 */
import { confirmDialog } from "../../ui/dialogs";
import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { BookOpenIcon } from "@phosphor-icons/react/dist/csr/BookOpen";
import { CheckIcon } from "@phosphor-icons/react/dist/csr/Check";
import { ClipboardTextIcon } from "@phosphor-icons/react/dist/csr/ClipboardText";
import { CopyIcon } from "@phosphor-icons/react/dist/csr/Copy";
import { FilmStripIcon } from "@phosphor-icons/react/dist/csr/FilmStrip";
import { ImageIcon } from "@phosphor-icons/react/dist/csr/Image";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { TrashSimpleIcon } from "@phosphor-icons/react/dist/csr/TrashSimple";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { usePosterUrl } from "../../media/posterUrls";
import { copyImageToClipboard, notify, usePrompts } from "./store";
import { coverImages, searchPrompts } from "./core";
import { run } from "../../commands/ui";
import type { PromptEntry, PromptImage } from "./types";

const reducedMotion = () =>
  typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function Thumb({ img, className }: { img: PromptImage; className?: string }) {
  const url = usePosterUrl(img.blobKey);
  return url ? <img className={className} src={url} alt="" loading="lazy" decoding="async" /> : <span className={`${className ?? ""} pr-thumb-empty`} />;
}

/* --------------------------------- sidebar --------------------------------- */

function SideCard({ prompt }: { prompt: PromptEntry }) {
  const selected = usePrompts((s) => s.selectedId === prompt.id);
  const all = coverImages(prompt, 99);
  const covers = all.slice(0, 3); // exact 9:16 tiles — never cropped
  const extra = all.length - covers.length;

  // Prompts without images stay a slim one-line row, not a giant box.
  if (covers.length === 0) {
    return (
      <button
        className={`pr-side-card slim ${selected ? "on" : ""}`}
        onClick={() => usePrompts.getState().select(prompt.id)}
        title={prompt.title}
      >
        {prompt.kind === "video" ? <FilmStripIcon size={12} /> : <ImageIcon size={12} />}
        <span className="ell">{prompt.title}</span>
        <em>no images</em>
      </button>
    );
  }

  return (
    <button
      className={`pr-side-card ${selected ? "on" : ""}`}
      onClick={() => usePrompts.getState().select(prompt.id)}
      title={prompt.title}
    >
      <span className="pr-covers">
        <Thumb img={covers[0]} className="pr-cover-bg" />
        <span className="pr-cover-row">
          {covers.map((img) => (
            <Thumb key={img.id} img={img} className="pr-cover" />
          ))}
        </span>
        {extra > 0 && <span className="pr-more">+{extra}</span>}
      </span>
      <span className="pr-side-meta">
        {prompt.kind === "video" ? <FilmStripIcon size={11} /> : <ImageIcon size={11} />}
        <span className="ell">{prompt.title}</span>
      </span>
    </button>
  );
}

function Sidebar() {
  const prompts = usePrompts((s) => s.prompts);
  const filters = usePrompts((s) => s.filters);
  const list = searchPrompts(Object.values(prompts), filters);
  return (
    <aside className="lib-sidebar pr-sidebar">
      <button className="lib-add ico-btn" onClick={() => usePrompts.getState().createPrompt()}>
        <PlusIcon size={14} weight="bold" /> New prompt
      </button>
      <input
        className="meta-input"
        placeholder="Search prompts…"
        value={filters.query}
        onChange={(e) => usePrompts.getState().setFilters({ query: e.target.value })}
      />
      <div className="pr-kind-row">
        {(["all", "image", "video"] as const).map((k) => (
          <button
            key={k}
            className={`facet-chip ${filters.kind === k ? "on" : ""}`}
            onClick={() => usePrompts.getState().setFilters({ kind: k })}
          >
            {k === "all" ? "All" : k === "image" ? "Images" : "Videos"}
          </button>
        ))}
      </div>
      <div className="pr-side-list">
        {list.map((p) => (
          <SideCard key={p.id} prompt={p} />
        ))}
        {list.length === 0 && <div className="lib-note">Nothing here yet — create a prompt and attach example outputs.</div>}
      </div>
    </aside>
  );
}

/* ---------------------------------- editor --------------------------------- */

function VersionChip({
  promptId,
  versionId,
  name,
  active,
  deletable,
}: {
  promptId: string;
  versionId: string;
  name: string;
  active: boolean;
  deletable: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  if (editing !== null) {
    return (
      <input
        className="meta-input pr-ver-input"
        autoFocus
        value={editing}
        onChange={(e) => setEditing(e.target.value)}
        onBlur={() => {
          usePrompts.getState().renameVersion(promptId, versionId, editing);
          setEditing(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") setEditing(null);
        }}
      />
    );
  }
  return (
    <span className={`pr-ver-chip ${active ? "on" : ""}`}>
      <button
        className="pr-ver-name"
        title="Click to switch · double-click to rename"
        onClick={() => usePrompts.getState().setActiveVersion(promptId, versionId)}
        onDoubleClick={() => setEditing(name)}
      >
        {name}
      </button>
      {deletable && (
        <button
          className="pr-ver-x ico-btn"
          title="Delete this version"
          onClick={() => usePrompts.getState().deleteVersion(promptId, versionId)}
        >
          <XIcon size={10} weight="bold" />
        </button>
      )}
    </span>
  );
}

function ImageTile({ promptId, versionId, img }: { promptId: string; versionId: string; img: PromptImage; title: string }) {
  const url = usePosterUrl(img.blobKey);
  const toast = notify;
  return (
    <div
      className="pr-tile"
      title="Double-click: copy to canvas"
      onDoubleClick={() => void run("prompts.sendImageToCanvas", { promptId, imageId: img.id })}
    >
      {url ? <img src={url} alt="" loading="lazy" decoding="async" /> : <span className="pr-thumb-empty" />}
      <span className="pr-tile-actions">
        <button
          className="icon-btn ico-btn"
          title="Copy image to clipboard (PNG)"
          onClick={(e) => {
            e.stopPropagation();
            void copyImageToClipboard(img.blobKey).then((ok) => toast(ok ? "Image copied" : "Couldn't copy image"));
          }}
        >
          <ClipboardTextIcon size={12} />
        </button>
        <button
          className="icon-btn ico-btn"
          title="Remove image"
          onClick={(e) => {
            e.stopPropagation();
            usePrompts.getState().removeImage(promptId, versionId, img.id);
          }}
        >
          <TrashSimpleIcon size={12} />
        </button>
      </span>
    </div>
  );
}

function Gallery({
  prompt,
  versionId,
  images,
  name,
}: {
  prompt: PromptEntry;
  versionId: string;
  images: PromptImage[];
  name: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const expandRef = useRef<HTMLDivElement>(null);
  const key = `${prompt.id}:${versionId}`;
  useEffect(() => setExpanded(false), [key]);

  useEffect(() => {
    if (!expanded || !expandRef.current || reducedMotion()) return;
    gsap.fromTo(
      expandRef.current,
      { height: 0, opacity: 0 },
      { height: "auto", opacity: 1, duration: 0.28, ease: "power2.out", clearProps: "height" },
    );
  }, [expanded]);

  const collapse = () => {
    const el = expandRef.current;
    if (!el || reducedMotion()) return setExpanded(false);
    gsap.to(el, { height: 0, opacity: 0, duration: 0.2, ease: "power2.in", onComplete: () => setExpanded(false) });
  };

  const stack = images.slice(-3); // newest on top of the fan
  return (
    <>
      <div className="pr-gallery-head">
        Example outputs <em>({images.length})</em>
      </div>
      <div className="pr-strip">
        <button
          className="pr-add-tile ico-btn"
          title="Add example images"
          onClick={() =>
            void usePrompts
              .getState()
              .addImages(prompt.id, versionId)
              .then(() => setExpanded(true))
          }
        >
          <PlusIcon size={22} weight="light" />
        </button>
        {images.length > 0 && (
          <button
            className={`pr-stack ${expanded ? "on" : ""}`}
            title={expanded ? "Collapse" : `Show all ${images.length} images`}
            onClick={() => (expanded ? collapse() : setExpanded(true))}
          >
            {stack.map((img, i) => (
              <span key={img.id} className="pr-stack-layer" style={{ transform: `translate(${(stack.length - 1 - i) * 7}px, ${(stack.length - 1 - i) * 7}px)` }}>
                <Thumb img={img} className="pr-stack-img" />
              </span>
            ))}
            <span className="pr-stack-count">{images.length}</span>
          </button>
        )}
        {images.length === 0 && (
          <div className="lib-note">No example outputs on “{name}” yet — add the images this prompt produced.</div>
        )}
      </div>
      {expanded && images.length > 0 && (
        <div className="pr-expand" ref={expandRef}>
          {images.map((img) => (
            <ImageTile key={img.id} promptId={prompt.id} versionId={versionId} img={img} title={prompt.title} />
          ))}
        </div>
      )}
    </>
  );
}

function Editor() {
  const prompt = usePrompts((s) => (s.selectedId ? s.prompts[s.selectedId] : undefined));
  const activeMap = usePrompts((s) => s.activeVersion);
  const toast = notify;
  const [copied, setCopied] = useState(false);
  const paneRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCopied(false);
    if (prompt && paneRef.current && !reducedMotion()) {
      gsap.fromTo(paneRef.current, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.2, ease: "power2.out", clearProps: "all" });
    }
  }, [prompt?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!prompt) {
    return (
      <div className="lib-empty">
        <div className="big">Your prompt recipes, with receipts</div>
        <div>Create a prompt, paste its text, and attach example outputs — later you'll find it by the LOOK, not the words.</div>
      </div>
    );
  }

  const version = prompt.versions.find((v) => v.id === activeMap[prompt.id]) ?? prompt.versions[0];
  const s = usePrompts.getState;

  const copyText = () => {
    void navigator.clipboard.writeText(version.text).then(() => {
      setCopied(true);
      toast("Prompt copied");
      setTimeout(() => setCopied(false), 1400);
    });
  };

  return (
    <div className="pr-editor" ref={paneRef}>
      <div className="pr-head">
        <input
          className="meta-input edit-name pr-title"
          value={prompt.title}
          onChange={(e) => s().updatePrompt(prompt.id, { title: e.target.value })}
          placeholder="Prompt name"
        />
        <span className="view-switch">
          <button className={`ico-btn${prompt.kind === "image" ? " on" : ""}`} onClick={() => s().updatePrompt(prompt.id, { kind: "image" })}>
            <ImageIcon size={12} weight={prompt.kind === "image" ? "fill" : "regular"} /> Image
          </button>
          <button className={`ico-btn${prompt.kind === "video" ? " on" : ""}`} onClick={() => s().updatePrompt(prompt.id, { kind: "video" })}>
            <FilmStripIcon size={12} weight={prompt.kind === "video" ? "fill" : "regular"} /> Video
          </button>
        </span>
        <button
          className="icon-btn ico-btn"
          title="Delete this prompt"
          onClick={() => {
            void confirmDialog({ title: `Delete "${prompt.title}"?`, message: "Its images go with it.", okLabel: "Delete", danger: true }).then((ok) => ok && s().deletePrompt(prompt.id));
          }}
        >
          <TrashSimpleIcon size={14} />
        </button>
      </div>

      <div className="pr-ver-row">
        {prompt.versions.map((v) => (
          <VersionChip
            key={v.id}
            promptId={prompt.id}
            versionId={v.id}
            name={v.name}
            active={v.id === version.id}
            deletable={prompt.versions.length > 1}
          />
        ))}
        <button className="facet-chip ico-btn" title="Add a version" onClick={() => s().addVersion(prompt.id)}>
          <PlusIcon size={11} weight="bold" /> version
        </button>
      </div>

      <div className="pr-text-row">
        <textarea
          className="meta-input pr-text"
          rows={5}
          placeholder="The prompt text for this version…"
          value={version.text}
          onChange={(e) => s().setVersionText(prompt.id, version.id, e.target.value)}
        />
        <button className="panel-btn accent pr-copy ico-btn" title="Copy the prompt text" onClick={copyText}>
          {copied ? <CheckIcon size={13} weight="bold" /> : <CopyIcon size={13} />} {copied ? "Copied" : "Copy prompt"}
        </button>
      </div>

      <Gallery prompt={prompt} versionId={version.id} images={version.images} name={version.name} />
    </div>
  );
}

export function PromptsView() {
  const init = usePrompts((s) => s.init);
  useEffect(() => {
    void init();
  }, [init]);
  return (
    <div className="library-view">
      <Sidebar />
      <Editor />
    </div>
  );
}

export const PROMPTS_ICON = BookOpenIcon;
