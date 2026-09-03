/**
 * The Image Generation node. No preview well — this node is the *machine*:
 * a prompt box (with @-references to attached images), the blue reference
 * input on the left, an output on the right, Run, and the floating settings
 * pill underneath: [1x] [Model ⌄] [9:16 ⌄] | [copy] [delete].
 */
import { memo, useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { NoteAnchor, NoteBadge } from "./noteBits";
import { BookOpen, ChevronDown, Copy, Image as ImageIcon, ImagePlus, Trash2 } from "lucide-react";
import type { Aspect, Batch, FlowEdgeData, GenNodeData, ModelId } from "../../types";
import { useCanvas } from "../../state/canvasStore";
import { useApp } from "../../state/appStore";
import { ASPECTS, cycleBatch, DEFAULT_ASPECT, DEFAULT_BATCH, modelById } from "../../plugins/gen-kit/catalog";
import { hasCommand, run } from "../../commands/ui";
import { ModelPicker } from "../ModelPicker";

function ImageGenNodeInner({ id, data, selected }: NodeProps) {
  const d = data as GenNodeData;
  const model = modelById(d.model);
  const aspect: Aspect = d.aspect ?? DEFAULT_ASPECT;
  const batch: Batch = d.batch ?? DEFAULT_BATCH;

  const rootRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const [prompt, setPrompt] = useState(d.prompt);
  useEffect(() => setPrompt(d.prompt), [d.prompt]); // reflect undo/redo
  const [menu, setMenu] = useState<null | "model" | "aspect">(null);
  const [mentionOpen, setMentionOpen] = useState(false);

  // "+ → Generate image" asked this node's prompt box to take focus.
  const focusPromptId = useApp((s) => s.focusPromptId);
  useEffect(() => {
    if (focusPromptId !== id) return;
    taRef.current?.focus();
    useApp.getState().setFocusPrompt(null);
  }, [focusPromptId, id]);

  // Names of attached reference images, for the @ popup + the refs chip.
  // useShallow: the selector builds a fresh array each call, so compare its
  // CONTENTS — without this, React sees a "new snapshot" every check and
  // re-renders forever (Maximum update depth exceeded).
  const refNames = useCanvas(
    useShallow((s) => {
      const ids = s.edges
        .filter((e) => e.target === id && (e.data as FlowEdgeData | undefined)?.kind === "ref")
        .map((e) => e.source);
      return s.nodes
        .filter((n) => ids.includes(n.id))
        .map((n) => String((n.data as { name?: string }).name ?? "image"));
    }),
  );

  // Close dropdowns on any click outside this node.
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
    // Typing "@" at the end offers the attached references.
    setMentionOpen(v.endsWith("@"));
  };
  const insertMention = (index: number) => {
    const next = `${prompt.slice(0, -1)}@${index + 1} `;
    setPrompt(next);
    setMentionOpen(false);
    void run("canvas.commitPrompt", { nodeId: id, prompt: next });
    taRef.current?.focus();
  };

  const deleteNode = () => void run("canvas.deleteNodes", { nodeIds: [id] });

  const copyPrompt = () => {
    void navigator.clipboard.writeText(prompt);
    useApp.getState().toast("Prompt copied");
  };

  return (
    <div ref={rootRef} className={selected ? "rf-selected" : ""}>
      <NoteAnchor />
      <NoteBadge nodeId={id} />
      <div className="node-float-head">
        <ImageIcon size={13} />
        <span>Image</span>
        <span className="float-model">{model.name}</span>
      </div>

      <div className="gen2-card">
        <textarea
          ref={taRef}
          className="gen2-prompt nodrag nowheel"
          placeholder="Describe the image..."
          rows={3}
          value={prompt}
          onChange={(e) => onPromptChange(e.target.value)}
          onBlur={commitPrompt}
        />
        <div className="gen2-actions">
          {refNames.length >= 2 && (
            <button
              className="chip-btn nodrag"
              title={d.refsCollapsed ? "Show the reference images" : "Stack the reference images"}
              onClick={() => void run(d.refsCollapsed ? "gen.expandRefs" : "gen.collapseRefs", { genId: id })}
            >
              {refNames.length} refs {d.refsCollapsed ? "▸" : "▾"}
            </button>
          )}
          {refNames.length === 1 && <span className="chip-info">1 ref</span>}
          <span className="grow" />
          <button className="run-btn nodrag" title="Generate (placeholder renders for now)" onClick={() => void run("gen.run", { genId: id })}>
            Run
          </button>
        </div>

        {mentionOpen && (
          <div className="mention-pop nodrag nopan">
            {refNames.length === 0 ? (
              <div className="mention-empty">No reference images attached yet</div>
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
          title="Images per run — click to cycle 1x → 4x"
          onClick={() => patch({ batch: cycleBatch(batch) })}
        >
          {batch}x
        </button>
        <button className="pill-btn strong" title="Model" onClick={() => setMenu(menu === "model" ? null : "model")}>
          {model.name} <ChevronDown size={12} />
        </button>
        <button className="pill-btn" title="Aspect ratio" onClick={() => setMenu(menu === "aspect" ? null : "aspect")}>
          {aspect} <ChevronDown size={12} />
        </button>
        <span className="pill-sep" />
        {hasCommand("prompts.openPicker") && ( // the Prompts plugin may be disabled: then there is no button (Phase 7)
          <button
            className="pill-btn icon"
            title="Insert a prompt from your library"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); void run("prompts.openPicker", { genId: id, kind: "image" }); }}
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

      {menu === "model" && (
        <ModelPicker
          current={model.id}
          onPick={(m) => {
            patch({ model: m as ModelId });
            setMenu(null);
          }}
        />
      )}
      {menu === "aspect" && (
        <div className="mini-menu nodrag nopan">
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

      {/* Blue reference input — drag a connection onto it, or click to upload. */}
      <Handle
        type="target"
        position={Position.Left}
        id="ref"
        className="ref-handle"
        title="Reference images — click to upload, or drag an image node's output here"
        onClick={(e) => {
          e.stopPropagation();
          void run("gen.addReferenceUploads", { genId: id });
        }}
      >
        <ImagePlus size={13} style={{ pointerEvents: "none" }} />
      </Handle>
      <Handle type="source" position={Position.Right} id="out" className="out-handle" />
    </div>
  );
}

export const ImageGenNode = memo(ImageGenNodeInner);
