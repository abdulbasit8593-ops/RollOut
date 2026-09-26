/**
 * The canvas's dot grid. Memoised and the owner of useThemeVersion: the dots read
 * the --grid-dot token at render, so a theme change re-renders this and nothing
 * else of the canvas (FlowCanvas no longer re-renders on a theme switch).
 */
import { memo } from "react";
import { Background, BackgroundVariant } from "@xyflow/react";
import { cssToken } from "../theme/cssToken";
import { useThemeVersion } from "../theme/useThemeVersion";

export const CanvasBackground = memo(function CanvasBackground() {
  useThemeVersion();
  return <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color={cssToken("--grid-dot")} />;
});
