/**
 * The Video Generation node. Same shape as the image generator, plus:
 *   - model picker fed by the provider's catalog (gen-kit/catalog.ts)
 *   - duration button (the model's catalog durations — clamped on switch)
 *   - a Frames ⇄ Ingredients mode toggle
 *   - frames mode: TWO blue slots bottom-left (first frame / last frame,
 *     one image each); ingredients mode: ONE blue input taking many refs
 *     (images always; videos too when the model's capabilities allow them)
 */
import { memo, useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from "@xyflow/react";
import { NoteAnchor, NoteBadge } from "./noteBits";
import { BookOpen, ChevronDown, Clapperboard, Copy, ImagePlus, Layers, Trash2 } from "lucide-react";
import type { FlowEdgeData, GenNodeData, VideoMode, VideoModelId } from "../../types";
import { useCanvas } from "../../state/canvasStore";
import { useApp } from "../../state/appStore";
import { ASPECTS, DEFAULT_ASPECT,
  clampDuration,
  cycleBatch,
  DEFAULT_BATCH,
  DEFAULT_DURATION,
  DEFAULT_VIDEO_MODE,
  videoModelById,
  videoModelViews,
  videoRefsAllowed,
} from "../../plugins/gen-kit/catalog";
import { hasCommand, run } from "../../commands/ui";
import { durationsOf } from "../../plugins/gen-kit/catalog";
import { ModelPicker } from "../ModelPicker";

function VideoGenNodeInner({ id, data, selected }: NodeProps) {
  const d = data as GenNodeData;
  const model = videoModelById(d.videoModel);
  const mode: VideoMode = d.mode ?? DEFAULT_VIDEO_MODE;
  const durationSec = d.durationSec ?? DEFAULT_DURATION;
  const aspect = d.aspect ?? DEFAULT_ASPECT;
  const batch = d.batch ?? DEFAULT_BATCH;

  const rootRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const [prompt, setPrompt] = useState(d.prompt);
  useEffect(() => setPrompt(d.prompt), [d.prompt]);
  const [menu, setMenu] = useState<null | "model" | "duration" | "aspect">(null);
  const [mentionOpen, setMentionOpen] = useState(false);

  // Handles change with the mode — tell React Flow to re-measure them.
  const updateNodeInternals = useUpdateNodeInternals();
  useEffect(() => updateNodeInternals(id), [mode, id, updateNodeInternals]);

  const focusPromptId = useApp((s) => s.focusPromptId);
  useEffect(() => {
    if (focusPromptId !== id) return;
    taRef.current?.focus();
    useApp.getState().setFocusPrompt(null);
  }, [focusPromptId, id]);

  // Attached references (for the @ popup + the refs chip). useShallow: the
  // selector builds a fresh array each call — compare contents, not identity.
  const refNames = useCanvas(
    useShallow((s) => {
      const ids = s.edges
        .filter((e) => e.target === id && (e.data as FlowEdgeData | undefined)?.kind === "ref")
        .map((e) => e.source);
      return s.nodes
        .filter((n) => ids.includes(n.id))
        .map((n) => String((n.data as { name?: string }).name ?? "media"));
    }),
  );
  const ingredientCount = useCanvas((s) =>
    s.edges.filter(
      (e) =>
        e.target === id &&
        (e.data as FlowEdgeData | undefined)?.kind === "ref" &&
        !(e.data as FlowEdgeData | undefined)?.slot,
    ).length,
  );
  const firstFilled = useCanvas((s) =>
    s.edges.some((e) => e.target === id && (e.data as FlowEdgeData | undefined)?.slot === "first"),
  );
  const lastFilled = useCanvas((s) =>
    s.edges.some((e) => e.target === id && (e.data as FlowEdgeData | undefined)?.slot === "last"),
  );

  useEffect(() => {
    if (!menu && !mentionOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as globalThis.Node)) {
        setMenu(null);
        setMentionOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [menu, mentionOpen]);

  const patch = (p: Record<string, unknown>) => void run("canvas.setNodeParams", { nodeIds: [id], patch: p });
  const commitPrompt = () => {
    if (prompt !== d.prompt) void run("canvas.commitPrompt", { nodeId: id, prompt });
  };

  const onPromptChange = (v: string) => {
    setPrompt(v);
    setMentionOpen(v.endsWith("@"));
  };
  const insertMention = (index: number) => {
    const next = `${prompt.slice(0, -1)}@${index + 1} `;
    setPrompt(next);
    setMentionOpen(false);
    void run("canvas.commitPrompt", { nodeId: id, prompt: next });
    taRef.current?.focus();
  };

  const pickModel = (m: string) => {
    const vm = m as VideoModelId;
    patch({ videoModel: vm, durationSec: clampDuration(vm, durationSec) });
    setMenu(null);
  };

  const deleteNode = () => void run("canvas.deleteNodes", { nodeIds: [id] });

  const copyPrompt = () => {
    void navigator.clipboard.writeText(prompt);
    useApp.getState().toast("Prompt copied");
  };

  const refsHint = videoRefsAllowed(model.id, mode) ? "images + videos" : "images only";

  return (
    <div ref={rootRef} className={selected ? "rf-selected" : ""}>
      <NoteAnchor />
      <NoteBadge nodeId={id} />
      <div className="node-float-head">
        <Clapperboard size={13} />
        <span>Video</span>
        <span className="float-model">{model.name}</span>
      </div>

      <div className="gen2-card">
        <textarea
          ref={taRef}
          className="gen2-prompt nodrag nowheel"
          placeholder="Describe the video..."
          rows={3}
          value={prompt}
          onChange={(e) => onPromptChange(e.target.value)}
          onBlur={commitPrompt}
        />
        <div className="gen2-actions">
          {mode === "ingredients" && ingredientCount >= 2 && (
            <button
              className="chip-btn nodrag"
              title={d.refsCollapsed ? "Show the reference pile" : "Stack the references"}
              onClick={() => void run(d.refsCollapsed ? "gen.expandRefs" : "gen.collapseRefs", { genId: id })}
            >
              {ingredientCount} refs {d.refsCollapsed ? "▸" : "▾"}
            </button>
          )}
          {mode === "ingredients" && ingredientCount === 1 && <span className="chip-info">1 ref</span>}
          {mode === "frames" && (
            <span className="chip-info">
              {firstFilled ? "1✓" : "1·"} {lastFilled ? "2✓" : "2·"} frames
            </span>
          )}
          <span className="grow" />
          <button
            className="run-btn nodrag"
            title="Generate (placeholder renders for now)"
            onClick={() => void run("gen.run", { genId: id })}
          >
            Run
          </button>
        </div>

        {mentionOpen && (
          <div className="mention-pop nodrag nopan">
            {refNames.length === 0 ? (
              <div className="mention-empty">No references attached yet</div>
            ) : (
              refNames.map((name, i) => (
                <button key={i} onClick={() => insertMention(i)}>
                  <em>@{i + 1}</em> {name}
                </button>
              ))
            )}
          </div>
        )}
      </div>

      {/* The floating settings pill under the card. */}
      <div className="gen-pill nodrag">
        <button
          className="pill-btn"
          title="Videos per run — click to cycle 1x → 4x"
          onClick={() => patch({ batch: cycleBatch(batch) })}
        >
          {batch}x
        </button>
        <button className="pill-btn strong" title="Model" onClick={() => setMenu(menu === "model" ? null : "model")}>
          {model.name} <ChevronDown size={12} />
        </button>
        <button className="pill-btn" title="Clip length" onClick={() => setMenu(menu === "duration" ? null : "duration")}>
          {durationSec}s <ChevronDown size={12} />
        </button>
        <button className="pill-btn" title="Aspect ratio" onClick={() => setMenu(menu === "aspect" ? null : "aspect")}>
          {aspect} <ChevronDown size={12} />
        </button>
        <button
          className="pill-btn"
          title={`Reference mode — click to switch (references: ${refsHint})`}
          onClick={() => { patch({ mode: mode === "frames" ? "ingredients" : "frames" }); useApp.getState().setLibOpen("canvas", true); }}
        >
          <Layers size={12} /> {mode === "frames" ? "Frames" : "Ingredients"}
        </button>
        <span className="pill-sep" />
        {hasCommand("prompts.openPicker") && ( // the Prompts plugin may be disabled: then there is no button (Phase 7)
          <button
            className="pill-btn icon"
            title="Insert a prompt from your library"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); void run("prompts.openPicker", { genId: id, kind: "video" }); }}
          >
            <BookOpen size={13} />
          </button>
        )}
        <button className="pill-btn icon" title="Copy prompt" onClick={copyPrompt}>
          <Copy size={13} />
        </button>
        <button className="pill-btn icon danger" title="Delete this generator" onClick={deleteNode}>
          <Trash2 size={13} />
        </button>
      </div>

      {menu === "model" && <ModelPicker current={model.id} models={videoModelViews()} onPick={pickModel} />}
      {menu === "duration" && (
        <div className="mini-menu nodrag nopan" style={{ left: 170 }}>
          {durationsOf(model.id).map((sec) => (
            <button
              key={sec}
              className={sec === durationSec ? "on" : ""}
              onClick={() => {
                patch({ durationSec: sec });
                setMenu(null);
              }}
            >
              {sec}s
            </button>
          ))}
        </div>
      )}
      {menu === "aspect" && (
        <div className="mini-menu nodrag nopan" style={{ left: 236 }}>
          {ASPECTS.map((a) => (
            <button
              key={a}
              className={a === aspect ? "on" : ""}
              onClick={() => {
                patch({ aspect: a });
                setMenu(null);
              }}
            >
              {a}
            </button>
          ))}
        </div>
      )}

      {/*
        Reference inputs. ALL handles stay mounted in both modes — the
        inactive mode's handles become invisible "ghosts" so edges made in
        the other mode keep their anchor when the user toggles back & forth.
      */}
      <Handle
        type="target"
        position={Position.Left}
        id="ref"
        className={`ref-handle ${mode === "ingredients" ? "" : "ghost"}`}
        isConnectable={mode === "ingredients"}
        title={`References (${refsHint}) — click to upload, or drag a card's output here`}
        onClick={(e) => {
          if (mode !== "ingredients") return;
          e.stopPropagation();
          void run("gen.addReferenceUploads", { genId: id });
        }}
      >
        <ImagePlus size={13} style={{ pointerEvents: "none" }} />
      </Handle>
      <Handle
        type="target"
        position={Position.Left}
        id="frameFirst"
        className={`ref-handle slot ${firstFilled ? "filled" : ""} ${mode === "frames" ? "" : "ghost"}`}
        style={{ top: "58%" }}
        isConnectable={mode === "frames"}
        title="First frame — click to upload an image, or connect one"
        onClick={(e) => {
          if (mode !== "frames") return;
          e.stopPropagation();
          void run("gen.setFrameUpload", { genId: id, slot: "first" });
        }}
      >
        <span className="slot-label">1</span>
      </Handle>
      <Handle
        type="target"
        position={Position.Left}
        id="frameLast"
        className={`ref-handle slot ${lastFilled ? "filled" : ""} ${mode === "frames" ? "" : "ghost"}`}
        style={{ top: "82%" }}
        isConnectable={mode === "frames"}
        title="Last frame — click to upload an image, or connect one"
        onClick={(e) => {
          if (mode !== "frames") return;
          e.stopPropagation();
          void run("gen.setFrameUpload", { genId: id, slot: "last" });
        }}
      >
        <span className="slot-label">2</span>
      </Handle>
      <Handle type="source" position={Position.Right} id="out" className="out-handle" />
    </div>
  );
}

export const VideoGenNode = memo(VideoGenNodeInner);
