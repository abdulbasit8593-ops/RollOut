/**
 * The Activity tab's money section: the paid requests whose ending the app does not know (an intent in the ledger
 * with no outcome — the app closed, the wait timed out, the connection broke), each with an **Ask the provider**
 * button (`spend.resolve`, a person's click) — or, for a provider the app cannot ask, **I checked — close it** (the same
 * command, which records the request as unknown and sends nothing) — and the ledger's last lines. Nothing here re-sends
 * by itself.
 */
import { useState, useSyncExternalStore } from "react";
import { run } from "../../commands/ui";
import { formatPrice } from "../../kernel/spend/spendBook";
import type { LedgerLine } from "../../kernel/spend/ledger";
import { useApp } from "../../state/appStore";
import { spendFeed, spendFeedVersion, subscribeSpendFeed, type UnfinishedRow } from "./spendFeed";

const time = (ts: number) => new Date(ts).toLocaleTimeString([], { hour12: false });
const stamp = (ts: number) => new Date(ts).toLocaleString([], { hour12: false });

/** the price part of a line, when it has one */
const priceOf = (amount?: number, unit?: "credits" | "usd") => (amount === undefined ? "" : formatPrice(amount, unit ?? "credits"));

/** a ledger line in a few words */
function lineText(l: LedgerLine): string {
  const what = l.requestKey ?? l.note ?? l.approvalId ?? l.holdId ?? "";
  const end = l.kind === "outcome" && l.outcome ? `${l.outcome} · ` : "";
  const job = l.kind === "sent" && l.jobId ? ` · job ${l.jobId}` : "";
  return `${end}${what}${job}`;
}

function UnfinishedItem({ u }: { u: UnfinishedRow }) {
  const [asking, setAsking] = useState(false);
  const canAsk = u.can === "lookup" || u.can === "resend";
  const canClose = u.can === "cannotTell";
  const ask = async () => {
    setAsking(true);
    try {
      const r = await run("spend.resolve", { requestKey: u.requestKey });
      if (r.ok) useApp.getState().toast((r.value as { note: string }).note);
    } finally {
      setAsking(false);
    }
  };
  return (
    <div className="actions-row" title={`${u.requestKey}\n${u.canSay}`}>
      <span className="term-time">{stamp(u.at)}</span>
      <span className="actions-src">{u.providerId}</span>
      <span className="actions-name">{u.what}</span>
      <span className="actions-ms">{priceOf(u.amount, u.unit) || "price not known"}</span>
      {canAsk ? (
        <button className="chip-btn" disabled={asking} title={u.canSay} onClick={() => void ask()}>
          {asking ? "Asking…" : "Ask the provider"}
        </button>
      ) : canClose ? (
        <>
          <span className="actions-ok" title={u.canSay}>the app cannot ask this provider — look in it first</span>
          <button className="chip-btn" disabled={asking} title={u.canSay} onClick={() => void ask()}>
            {asking ? "Closing…" : "I checked — close it"}
          </button>
        </>
      ) : (
        <span className="actions-ok" title={u.canSay}>provider off</span>
      )}
    </div>
  );
}

export function SpendSection() {
  useSyncExternalStore(subscribeSpendFeed, spendFeedVersion, spendFeedVersion);
  const { unfinished, unfinishedTotal, lines, loaded } = spendFeed();
  return (
    <div className="proc-section">
      <div className="proc-head">
        <span className="proc-title">Unfinished paid requests</span>
        <em>{unfinishedTotal}</em>
      </div>
      {!loaded ? (
        <div className="term-empty">Reading the ledger…</div>
      ) : unfinished.length === 0 ? (
        <div className="term-empty">Every paid request has a known ending. A request whose ending is not known (the app closed or the wait broke off after it left) appears here; asking the provider never pays for it twice, and a provider the app cannot ask is checked by you, then closed.</div>
      ) : (
        <div className="actions-body proc-actions">
          {unfinished.map((u) => <UnfinishedItem key={u.requestKey} u={u} />)}
        </div>
      )}
      <div className="proc-head">
        <span className="proc-title">Ledger</span>
        <em>last {lines.length}</em>
      </div>
      {lines.length === 0 ? (
        <div className="term-empty">Approvals, holds, settles, releases and paid requests are written here, and kept after a restart.</div>
      ) : (
        <div className="actions-body proc-actions">
          {lines.map((l) => (
            <div key={l.seq ?? `${l.at}:${l.kind}`} className={`actions-row ${l.kind === "outcome" && l.outcome !== "done" ? "err" : ""}`} title={l.note}>
              <span className="term-time">{time(l.at)}</span>
              <span className="actions-src">{l.kind}</span>
              <span className="actions-name">{lineText(l)}</span>
              <span className="actions-ms">{priceOf(l.amount, l.unit)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
