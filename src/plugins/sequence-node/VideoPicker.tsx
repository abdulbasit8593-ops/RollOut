/**
 * The "Add videos" popup's body: this canvas's ready videos and audio cards
 * as tiles with checkboxes; the order of ticking is the order they land.
 */
import { useState } from "react";
import { CheckSquareIcon } from "@phosphor-icons/react/dist/csr/CheckSquare";
import { SquareIcon } from "@phosphor-icons/react/dist/csr/Square";
import { WaveformIcon } from "@phosphor-icons/react/dist/csr/Waveform";
import { usePosterUrl } from "../../media/posterUrls";
import { formatDuration } from "../../utils/format";
import { displayName } from "../../canvas/displayName";
import { canvasStore } from "../../state/canvasStore";
import type { SeqNodeLike } from "./store";

function Tile({ n, on, order, toggle }: { n: SeqNodeLike; on: boolean; order: number; toggle: () => void }) {
  const d = n.data as { posterKey?: string; durationSec?: number; mediaDurationSec?: number; kind?: string };
  const url = usePosterUrl(d.posterKey);
  const audio = d.kind === "audio";
  const name = displayName(n, (i) => canvasStore.getState().nodes.find((x) => x.id === i)).text;
  const dur = d.mediaDurationSec ?? d.durationSec;
  return (
    <button className={`vp-tile${on ? " on" : ""}`} onClick={toggle} title={name}>
      <div className="vp-thumb">
        {url ? <img src={url} alt="" draggable={false} loading="lazy" /> : audio ? <WaveformIcon size={22} /> : <div className="vp-thumb-empty" />}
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
