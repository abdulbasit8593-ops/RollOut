/**
 * A prompt example image as a tile (the card media standard): ONE `<img>`
 * at the THUMBNAIL tier (`thumb:promptimg:<id>`, made once from the stored
 * image and kept), decoded before it is shown, over the well colour until
 * it is — never the full example image as a thumbnail. The caller's class
 * sizes it exactly like the `<img>` it replaces.
 */
import { useId } from "react";
import { CardPictureImg } from "../../media/card/CardPicture";
import { PRIORITY } from "../../kernel/media/scheduler";

/** a prompt tile's long edge in CSS px (the side cards, the picker rows and the expanded grid are all small 9:16 tiles) */
const TILE_EDGE = 300;

export function PromptThumb({ blobKey, className }: { blobKey: string; className?: string }) {
  const owner = `prompts.thumb:${blobKey}:${useId()}`;
  return <CardPictureImg owner={owner} sourceKey={blobKey} avgColor="var(--bg-well)" cssLongEdge={TILE_EDGE} zoomAware={false} priority={PRIORITY.visible} className={className} />;
}
