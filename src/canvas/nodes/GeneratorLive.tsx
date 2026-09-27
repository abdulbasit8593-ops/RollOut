/**
 * The generator card's LIVE body (the node standard, F3) — ONE body for both
 * kinds (image / video, read from the manifest's out port). Everything lives
 * INSIDE the 440x212 box the manifest declares:
 *
 *   the prompt box        a textarea; the prompt commits on blur (`canvas.commitPrompt`:
 *                         one undo step when it changed); typing "@" offers the
 *                         attached references (a popover), a pick inserts "@N"
 *   the actions row       the references chip (2+ = stack / spread them), the prompt
 *                         library (when the Prompts plugin is on), Copy, Delete, Run (`gen.run`)
 *   the settings pill     batch (click cycles), the model (ModelPicker), the video's
 *                         duration, the aspect, the video's Frames / Ingredients mode —
 *                         every value a `canvas.setNodeParams` command (I18)
 *
 * Menus open through the shell's NodePopover (a portal; it closes on a pan /
 * zoom / drag or an outside press, and keeps the card live) — never a menu
 * inside the box, never a window listener. The shell draws the box, the
 * header (name, model, "2 running"), the note badge and the ports: the
 * reference ports' captions and clicks come from the manifest, and the other
 * mode's ports are ghosts, so a mode toggle moves no anchor and needs no
 * re-measure. The still tier is GeneratorStill.tsx (the same prompt metrics).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BookOpen, ChevronDown, Copy, Layers, Trash2 } from "lucide-react";
import type { LiveBodyProps } from "../shell/types";
import type { Aspect, ModelId, VideoModelId } from "../../types";
import { useApp } from "../../state/appStore";
import { ASPECTS, clampDuration, cycleBatch, durationsOf, imageModelViews, videoModelViews, videoRefsAllowed } from "../../plugins/gen-kit/catalog";
import { hasCommand, run } from "../../commands/ui";
import { ModelPicker } from "../ModelPicker";
import { generatorKind, generatorSettings, promptPlaceholder, referencesLabel } from "./generatorSettings";

type Menu = "model" | "duration" | "aspect" | "mention";

/** A popover's list of choices (the aspect and duration menus). */
function ChoiceMenu<T extends string | number>({ items, current, label, onPick }: { items: readonly T[]; current: T; label: (v: T) => string; onPick: (v: T) => void }) {
  return (
    <div className="mini-menu">
      {items.map((v) => (
        <button key={String(v)} className={v === current ? "on" : ""} onClick={() => onPick(v)}>
          {label(v)}
        </button>
      ))}
    </div>
  );
}

export function GeneratorLive({ id, data, manifest, facts, popover, setEditing }: LiveBodyProps) {
  const s = generatorSettings(generatorKind(manifest), data);
  const video = s.kind === "video";
  const taRef = useRef<HTMLTextAreaElement>(null);
  const [prompt, setPrompt] = useState(s.prompt);
  useEffect(() => setPrompt(s.prompt), [s.prompt]); // undo / redo / an agent's write
  const openMenu = useRef<Menu | null>(null);

  // "+ → Generate image" asked THIS card's prompt box to take the focus (nodeLive made the card live for it)
  const focusMe = useApp((st) => st.focusPromptId === id);
  useEffect(() => {
    if (!focusMe) return;
    taRef.current?.focus();
    if (document.activeElement !== taRef.current) setEditing(false); // the focus did not take: the card may go still again
    useApp.getState().setFocusPrompt(null);
  }, [focusMe, setEditing]);

  const patch = (p: Record<string, unknown>) => void run("canvas.setNodeParams", { nodeIds: [id], patch: p });
  const commitPrompt = (next: string) => {
    if (next !== s.prompt) void run("canvas.commitPrompt", { nodeId: id, prompt: next });
  };

  /** open (or, when it is the one showing, close) a popover under `anchor` */
  const toggle = (menu: Menu, anchor: HTMLElement | null, render: (close: () => void) => ReactNode) => {
    if (!anchor) return;
    if (popover.isOpen && openMenu.current === menu) {
      popover.close();
      return;
    }
    openMenu.current = menu;
    popover.open(anchor, render);
  };

  const refNames = facts.refs.names.map((n) => n ?? (video ? "media" : "image"));
  const offerMentions = (text: string) =>
    toggle("mention", taRef.current, (close) => (
      <div className="mention-list">
        {refNames.length === 0 ? (
          <div className="mention-empty">{video ? "No references attached yet" : "No reference images attached yet"}</div>
        ) : (
          refNames.map((name, i) => (
            <button
              key={i}
              onMouseDown={(e) => e.preventDefault() /* keep the prompt focused: one commit, the one below */}
              onClick={() => {
                const next = `${text.slice(0, -1)}@${i + 1} `;
                setPrompt(next);
                close();
                commitPrompt(next);
                taRef.current?.focus();
              }}
            >
              <em>@{i + 1}</em> {name}
            </button>
          ))
        )}
      </div>
    ));

  const onPromptChange = (v: string) => {
    setPrompt(v);
    // typing "@" at the end offers the attached references; anything else closes the offer
    if (v.endsWith("@")) {
      if (!(popover.isOpen && openMenu.current === "mention")) offerMentions(v);
    } else if (popover.isOpen && openMenu.current === "mention") popover.close();
  };

  const refs = referencesLabel(s, facts.refs);
  const ingredientRefs = video ? facts.refs.ingredientCount : facts.refs.names.length;
  const canStack = (!video || s.mode === "ingredients") && ingredientRefs >= 2;
  const refsHint = video ? (videoRefsAllowed(s.modelId, s.mode ?? "frames") ? "images + videos" : "images only") : "images";

  const copyPrompt = () => {
    void navigator.clipboard.writeText(prompt);
    useApp.getState().toast("Prompt copied");
  };

  return (
    <div className="gen-body">
      <textarea
        ref={taRef}
        className="gen-prompt gen-input nodrag nowheel"
        placeholder={promptPlaceholder(s.kind)}
        value={prompt}
        spellCheck
        onChange={(e) => onPromptChange(e.target.value)}
        onFocus={() => setEditing(true)}
        onBlur={() => {
          commitPrompt(prompt);
          setEditing(false);
        }}
      />
      <div className="gen-actions">
        {canStack ? (
          <button
            className="chip-btn nodrag"
            title={data.refsCollapsed ? "Show the references" : "Stack the references"}
            onClick={() => void run(data.refsCollapsed ? "gen.expandRefs" : "gen.collapseRefs", { genId: id })}
          >
            {refs} {data.refsCollapsed ? "▸" : "▾"}
          </button>
        ) : (
          refs && <span className="chip-info" title={`References: ${refsHint}`}>{refs}</span>
        )}
        <span className="grow" />
        {hasCommand("prompts.openPicker") && ( // the Prompts plugin may be disabled: then there is no button (Phase 7)
          <button className="pill-btn icon nodrag" title="Insert a prompt from your library" onClick={() => void run("prompts.openPicker", { genId: id, kind: s.kind })}>
            <BookOpen size={13} />
          </button>
        )}
        <button className="pill-btn icon nodrag" title="Copy prompt" onClick={copyPrompt}>
          <Copy size={13} />
        </button>
        <button className="pill-btn icon danger nodrag" title="Delete this generator" onClick={() => void run("canvas.deleteNodes", { nodeIds: [id] })}>
          <Trash2 size={13} />
        </button>
        <button className="run-btn nodrag" title={`Generate ${s.batch} ${video ? "video" : "image"}${s.batch > 1 ? "s" : ""}`} onClick={() => void run("gen.run", { genId: id })}>
          Run
        </button>
      </div>
      <div className="gen-pill nodrag">
        <button className="pill-btn" title={`${video ? "Videos" : "Images"} per run — click to cycle 1x → 4x`} onClick={() => patch({ batch: cycleBatch(s.batch) })}>
          {s.batch}x
        </button>
        <button
          className="pill-btn strong gen-model"
          title="Model"
          onClick={(e) =>
            toggle("model", e.currentTarget, (close) => (
              <ModelPicker
                current={s.modelId}
                models={video ? videoModelViews() : imageModelViews()}
                onPick={(m) => {
                  if (video) patch({ videoModel: m as VideoModelId, durationSec: clampDuration(m, s.durationSec ?? 0) });
                  else patch({ model: m as ModelId });
                  close();
                }}
              />
            ))
          }
        >
          <span className="gen-model-name">{s.modelName}</span> <ChevronDown size={12} />
        </button>
        {video && (
          <button
            className="pill-btn"
            title="Clip length"
            onClick={(e) =>
              toggle("duration", e.currentTarget, (close) => (
                <ChoiceMenu
                  items={durationsOf(s.modelId)}
                  current={s.durationSec ?? 0}
                  label={(sec) => `${sec}s`}
                  onPick={(sec) => {
                    patch({ durationSec: sec });
                    close();
                  }}
                />
              ))
            }
          >
            {s.durationSec}s <ChevronDown size={12} />
          </button>
        )}
        <button
          className="pill-btn"
          title="Aspect ratio"
          onClick={(e) =>
            toggle("aspect", e.currentTarget, (close) => (
              <ChoiceMenu
                items={ASPECTS}
                current={s.aspect}
                label={(a: Aspect) => a}
                onPick={(a) => {
                  patch({ aspect: a });
                  close();
                }}
              />
            ))
          }
        >
          {s.aspect} <ChevronDown size={12} />
        </button>
        {video && (
          <button
            className="pill-btn"
            title={`Reference mode — click to switch (references: ${refsHint})`}
            onClick={() => {
              patch({ mode: s.mode === "frames" ? "ingredients" : "frames" });
              useApp.getState().setLibOpen("canvas", true);
            }}
          >
            <Layers size={12} /> {s.mode === "frames" ? "Frames" : "Ingredients"}
          </button>
        )}
      </div>
    </div>
  );
}
