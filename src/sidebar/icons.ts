/**
 * The host's icon resolver (FP1-4, Phosphor since FP2-1b): manifests, tabs
 * and sidebar panels name an icon as a STRING ("an icon name the host
 * resolves"); this curated map turns the name into a component. The keys
 * are the names manifests already carry (they were lucide's — "LibraryBig",
 * "Wand2" — and stay stable so no manifest, recipe or test moves); the
 * values are Phosphor glyphs, each imported by its own path — the barrel
 * would drag 1500 icons through every transform. An unknown name draws a
 * cube, never crashes (I20's spirit for icons).
 */
import type { ComponentType } from "react";
import type { IconWeight } from "@phosphor-icons/react/dist/lib/types";
import { BookBookmarkIcon } from "@phosphor-icons/react/dist/csr/BookBookmark";
import { BookOpenIcon } from "@phosphor-icons/react/dist/csr/BookOpen";
import { BooksIcon } from "@phosphor-icons/react/dist/csr/Books";
import { BrainIcon } from "@phosphor-icons/react/dist/csr/Brain";
import { CloudIcon } from "@phosphor-icons/react/dist/csr/Cloud";
import { CubeIcon } from "@phosphor-icons/react/dist/csr/Cube";
import { CursorIcon } from "@phosphor-icons/react/dist/csr/Cursor";
import { FileTextIcon } from "@phosphor-icons/react/dist/csr/FileText";
import { FilmSlateIcon } from "@phosphor-icons/react/dist/csr/FilmSlate";
import { FilmStripIcon } from "@phosphor-icons/react/dist/csr/FilmStrip";
import { FolderOpenIcon } from "@phosphor-icons/react/dist/csr/FolderOpen";
import { GearSixIcon } from "@phosphor-icons/react/dist/csr/GearSix";
import { GraphIcon } from "@phosphor-icons/react/dist/csr/Graph";
import { HandIcon } from "@phosphor-icons/react/dist/csr/Hand";
import { ImageIcon } from "@phosphor-icons/react/dist/csr/Image";
import { ListNumbersIcon } from "@phosphor-icons/react/dist/csr/ListNumbers";
import { MagicWandIcon } from "@phosphor-icons/react/dist/csr/MagicWand";
import { MicrophoneIcon } from "@phosphor-icons/react/dist/csr/Microphone";
import { MagnifyingGlassPlusIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlassPlus";
import { WaveformIcon } from "@phosphor-icons/react/dist/csr/Waveform";
import { ClosedCaptioningIcon } from "@phosphor-icons/react/dist/csr/ClosedCaptioning";
import { NoteIcon } from "@phosphor-icons/react/dist/csr/Note";
import { PaletteIcon } from "@phosphor-icons/react/dist/csr/Palette";
import { PulseIcon } from "@phosphor-icons/react/dist/csr/Pulse";
import { PuzzlePieceIcon } from "@phosphor-icons/react/dist/csr/PuzzlePiece";
import { SparkleIcon } from "@phosphor-icons/react/dist/csr/Sparkle";
import { StackIcon } from "@phosphor-icons/react/dist/csr/Stack";
import { TerminalWindowIcon } from "@phosphor-icons/react/dist/csr/TerminalWindow";
import { TextTIcon } from "@phosphor-icons/react/dist/csr/TextT";
import { UploadSimpleIcon } from "@phosphor-icons/react/dist/csr/UploadSimple";
import { VideoCameraIcon } from "@phosphor-icons/react/dist/csr/VideoCamera";

/** what a resolved icon accepts — the props the chrome actually passes (Phosphor's `Icon` fits it) */
export type IconComponent = ComponentType<{ size?: number | string; weight?: IconWeight; className?: string; mirrored?: boolean }>;

/** manifest name → Phosphor glyph. Add a row here, never a second map (TopBar's own map was folded in, FP2-1b). */
const ICONS: Record<string, IconComponent> = {
  Activity: PulseIcon,
  BookMarked: BookBookmarkIcon,
  BookOpen: BookOpenIcon,
  Box: CubeIcon,
  Clapperboard: FilmSlateIcon,
  Cloud: CloudIcon,
  FileText: FileTextIcon,
  FolderOpen: FolderOpenIcon,
  Hand: HandIcon,
  Image: ImageIcon,
  Knowledge: BrainIcon,
  Layers: StackIcon,
  LibraryBig: BooksIcon,
  ListOrdered: ListNumbersIcon,
  Microphone: MicrophoneIcon,
  MagnifyingGlassPlus: MagnifyingGlassPlusIcon,
  MousePointer2: CursorIcon,
  Waveform: WaveformIcon,
  Captions: ClosedCaptioningIcon,
  Palette: PaletteIcon,
  Puzzle: PuzzlePieceIcon,
  Settings: GearSixIcon,
  Sparkles: SparkleIcon,
  SquareTerminal: TerminalWindowIcon,
  StickyNote: NoteIcon,
  Storyboard: FilmStripIcon,
  TextT: TextTIcon,
  Upload: UploadSimpleIcon,
  Video: VideoCameraIcon,
  Wand2: MagicWandIcon,
  Workflow: GraphIcon,
};

/** the component for a manifest icon name (a cube when unknown or absent) */
export function resolveIcon(name: string | undefined): IconComponent {
  return (name && ICONS[name]) || CubeIcon;
}

/** the names this host knows (docs + tests) */
export const KNOWN_ICONS: readonly string[] = Object.keys(ICONS);
