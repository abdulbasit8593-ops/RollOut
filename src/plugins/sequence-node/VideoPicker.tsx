/**
 * The "Add videos" popup's body: this canvas's ready videos and audio cards
 * as tiles with checkboxes; the order of ticking is the order they land.
 */
import { useId, useState } from "react";
import { CheckSquareIcon } from "@phosphor-icons/react/dist/csr/CheckSquare";
import { SquareIcon } from "@phosphor-icons/react/dist/csr/Square";
import { WaveformIcon } from "@phosphor-icons/react/dist/csr/Waveform";
import { CardPicture } from "../../media/card/CardPicture";
import { cardMediaOf } from "../../media/card/cardMediaOf";
import { PRIORITY } from "../../kernel/media/scheduler";
import { formatDuration } from "../../utils/format";
import { displayName } from "../../canvas/displayName";
import { canvasIndex } from "../../state/canvasIndex";
import type { SeqNodeLike } from "./store";

/** a picker tile's long edge in CSS px (a 9:16 tile in a popup grid: the thumbnail tier) */
const TILE_EDGE = 200;

function Tile({ n, on, order, toggle }: { n: SeqNodeLike; on: boolean; order: number; toggle: () => void }) {
  const d = n.data as { durationSec?: number; mediaDurationSec?: number };
  const media = cardMediaOf(n); // what the card shows on the canvas — the same picture here, at the thumbnail tier
  const owner = `seq.picker:${n.id}:${useId()}`; // never the node id: the canvas card keeps its own need
  const audio = media.kind === "audio";
  const name = displayName(n, (i) => canvasIndex.current().nodeById.get(i)).text;
  const dur = d.mediaDurationSec ?? d.durationSec;
  return (
    <button className={`vp-tile${on ? " on" : ""}`} onClick={toggle} title={name}>
      <div className="vp-thumb">
        {audio ? <WaveformIcon size={22} /> : <CardPicture owner={owner} sourceKey={media.pictureKey} avgColor={media.avgColor} cssLongEdge={TILE_EDGE} zoomAware={false} priority={PRIORITY.visible} fit={media.fit} />}
        {on && <span className="vp-order">{order}</span>}
        {dur !== undefined && <span className="dur">{formatDuration(dur)}</span>}
      </div>
      <div className="vp-name">
        {on ? <CheckSquareIcon size={13} weight="fill" /> : <SquareIcon size={13} />}
        <span className="ell">{name}</span>
      </div>
    </button>
  );
}

export function VideoPicker({ candidates, onChange }: { candidates: SeqNodeLike[]; onChange: (ids: string[]) => void }) {
  const [order, setOrder] = useState<string[]>([]);
  const toggle = (id: string) => {
    const next = order.includes(id) ? order.filter((x) => x !== id) : [...order, id];
    setOrder(next);
    onChange(next);
  };
  return (
    <div className="vp">
      <div className="vp-bar">
        <span>{order.length === 0 ? "Nothing ticked yet" : `${order.length} ticked`}</span>
        <span className="grow" />
        <button className="panel-btn mini" onClick={() => { const all = candidates.map((c) => c.id); setOrder(all); onChange(all); }}>
          Tick all
        </button>
        <button className="panel-btn mini" onClick={() => { setOrder([]); onChange([]); }}>
          Clear
        </button>
      </div>
      <div className="vp-grid">
        {candidates.map((c) => (
          <Tile key={c.id} n={c} on={order.includes(c.id)} order={order.indexOf(c.id) + 1} toggle={() => toggle(c.id)} />
        ))}
      </div>
    </div>
  );
}
