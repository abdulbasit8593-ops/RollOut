/**
 * The host's lucide resolver (FP1-4): manifests and sidebar panels name an
 * icon as a string ("a lucide icon name the host resolves"); this curated
 * map turns the name into a component. Curated on purpose — importing the
 * whole lucide namespace would drag every icon into the bundle for a lookup.
 * An unknown name draws a box, never crashes (I20's spirit for icons).
 */
import { Box, Clapperboard, FileText, Hand, Image, Layers, LibraryBig, ListOrdered, MousePointer2, Sparkles, StickyNote, Upload, Video, Wand2, type LucideIcon } from "lucide-react";

const ICONS: Record<string, LucideIcon> = { Box, Clapperboard, FileText, Hand, Image, Layers, LibraryBig, ListOrdered, MousePointer2, Sparkles, StickyNote, Upload, Video, Wand2 };

/** the lucide component for a manifest icon name (a box when unknown or absent) */
export function resolveIcon(name: string | undefined): LucideIcon {
  return (name && ICONS[name]) || Box;
}

/** the names this host knows (docs + tests) */
export const KNOWN_ICONS: readonly string[] = Object.keys(ICONS);
