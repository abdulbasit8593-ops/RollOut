/**
 * The node shell's icon table: a manifest names a header icon by its Phosphor
 * NAME (`ui.header.icon: "Waveform"`, JSON only), and this table resolves it
 * to a component imported PER ICON PATH (never the barrel — CLAUDE.md, FP2-4).
 * A name that is not in the table draws the fallback and is narrated once;
 * tests/nodeStandard.manifest.test.ts refuses a bundled manifest whose icon
 * does not resolve. A new node type that needs a new icon adds one import and
 * one row here.
 */
import type { Icon } from "@phosphor-icons/react/dist/lib/types";
import { ClosedCaptioningIcon } from "@phosphor-icons/react/dist/csr/ClosedCaptioning";
import { CubeIcon } from "@phosphor-icons/react/dist/csr/Cube";
import { FilmSlateIcon } from "@phosphor-icons/react/dist/csr/FilmSlate";
import { FilmStripIcon } from "@phosphor-icons/react/dist/csr/FilmStrip";
import { ImageIcon } from "@phosphor-icons/react/dist/csr/Image";
import { ImagesIcon } from "@phosphor-icons/react/dist/csr/Images";
import { MicrophoneIcon } from "@phosphor-icons/react/dist/csr/Microphone";
import { MusicNotesIcon } from "@phosphor-icons/react/dist/csr/MusicNotes";
import { NoteIcon } from "@phosphor-icons/react/dist/csr/Note";
import { PuzzlePieceIcon } from "@phosphor-icons/react/dist/csr/PuzzlePiece";
import { SkipBackIcon } from "@phosphor-icons/react/dist/csr/SkipBack";
import { SkipForwardIcon } from "@phosphor-icons/react/dist/csr/SkipForward";
import { SparkleIcon } from "@phosphor-icons/react/dist/csr/Sparkle";
import { SpeakerHighIcon } from "@phosphor-icons/react/dist/csr/SpeakerHigh";
import { StackIcon } from "@phosphor-icons/react/dist/csr/Stack";
import { TextTIcon } from "@phosphor-icons/react/dist/csr/TextT";
import { VideoCameraIcon } from "@phosphor-icons/react/dist/csr/VideoCamera";
import { WaveformIcon } from "@phosphor-icons/react/dist/csr/Waveform";
import { log } from "../../plugins/terminal/store";

export const NODE_ICONS: Readonly<Record<string, Icon>> = Object.freeze({
  ClosedCaptioning: ClosedCaptioningIcon,
  Cube: CubeIcon,
  FilmSlate: FilmSlateIcon,
  FilmStrip: FilmStripIcon,
  Image: ImageIcon,
  Images: ImagesIcon,
  Microphone: MicrophoneIcon,
  MusicNotes: MusicNotesIcon,
  Note: NoteIcon,
  PuzzlePiece: PuzzlePieceIcon,
  SkipBack: SkipBackIcon,
  SkipForward: SkipForwardIcon,
  Sparkle: SparkleIcon,
  SpeakerHigh: SpeakerHighIcon,
  Stack: StackIcon,
  TextT: TextTIcon,
  VideoCamera: VideoCameraIcon,
  Waveform: WaveformIcon,
});

/** the icon a name the table does not know draws */
export const FALLBACK_NODE_ICON: Icon = CubeIcon;
/** the icon of a placeholder card (a node type whose plugin is not enabled, I20) */
export const PLACEHOLDER_NODE_ICON = "PuzzlePiece";

const narrated = new Set<string>();

/** true when the table resolves this icon name */
export function hasNodeIcon(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(NODE_ICONS, name);
}

/** The header icon for a manifest's icon NAME; an unknown name draws the fallback (narrated once). */
export function nodeIcon(name: string | undefined): Icon | null {
  if (!name) return null;
  if (hasNodeIcon(name)) return NODE_ICONS[name];
  if (!narrated.has(name)) {
    narrated.add(name);
    log("canvas", `node header icon "${name}" is not in the shell's icon table (src/canvas/shell/icons.ts) — it draws the fallback`);
  }
  return FALLBACK_NODE_ICON;
}
