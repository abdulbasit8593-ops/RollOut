/** The one icon a result card shows for a non-ready status — driven by genStatusPresentation().icon. */
import { AlertTriangle, Ban, Clock3, Loader2 } from "lucide-react";
import type { GenStatusIcon as Icon } from "./genStatus";

export function GenStatusIcon({ icon }: { icon: Icon }) {
  switch (icon) {
    case "clock":
      return <Clock3 size={18} />;
    case "spinner":
      return <Loader2 size={18} className="spin" />;
    case "alert":
      return <AlertTriangle size={18} />;
    case "ban":
      return <Ban size={18} />;
    case null:
      return null;
  }
}
