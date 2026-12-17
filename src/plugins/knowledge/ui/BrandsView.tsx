/**
 * The Knowledge tab's Brands view: brands → products → facts. Every fact
 * shows its value, its evidence (which photo, from whom, valid from when) and
 * its status; a fact with no evidence wears a "needs evidence" badge, and only
 * a CONFIRMED fact WITH evidence is marked "drives checks". Every button is a
 * person's dispatch (`run` → source "ui"): set up a brand and its accounts and
 * cut (`knowledge.setBrand`), add a product (`knowledge.addProduct`), add a
 * fact (`knowledge.addFact`, it arrives proposed) and confirm one
 * (`knowledge.confirmFact` — asks for the evidence first when there is none).
 */
import { useEffect, useMemo, useState } from "react";
import { dispatch } from "../../../kernel/commands/bus";
import { run } from "../../../commands/ui";
import { promptDialog } from "../../../ui/dialogs";
import { FACT_KEYS, SIZE_AGAINST, factUsable, type BrandPack, type FactEvidence, type FactKey, type Page, type Product, type ProductFact } from "../../../kernel/protocol/harness";
import { useKnowledgeUi } from "./store";

const valueText = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
const evidenceText = (e: FactEvidence | null) => (e ? [e.from && `from ${e.from}`, e.path, e.validFrom && `valid from ${e.validFrom}`, e.note].filter(Boolean).join(" · ") : "");

/** "prov: account, prov2: other" ⇄ accounts */
const accountsText = (p: BrandPack) => p.accounts.map((a) => `${a.providerId}: ${a.account}`).join(", ");
function parseAccounts(text: string): { providerId: string; account: string }[] | string {
  const out: { providerId: string; account: string }[] = [];
  for (const part of text.split(",").map((s) => s.trim()).filter(Boolean)) {
    const i = part.indexOf(":");
    if (i <= 0 || !part.slice(i + 1).trim()) return `"${part}" is not provider: account.`;
    out.push({ providerId: part.slice(0, i).trim(), account: part.slice(i + 1).trim() });
  }
  return out;
}

function Settings({ pack }: { pack: BrandPack }) {
  const [accounts, setAccounts] = useState(accountsText(pack));
  const [speed, setSpeed] = useState(String(pack.edit.speed));
  const [noRepeat, setNoRepeat] = useState(pack.edit.noRepeat);
  const [fault, setFault] = useState("");
  useEffect(() => {
    setAccounts(accountsText(pack));
    setSpeed(String(pack.edit.speed));
    setNoRepeat(pack.edit.noRepeat);
    setFault("");
  }, [pack]);
  const save = async () => {
    const parsed = parseAccounts(accounts);
    if (typeof parsed === "string") return setFault(parsed);
    const n = Number(speed);
    if (!Number.isFinite(n)) return setFault("The speed is a number, for example 1.04.");
    const r = await run("knowledge.setBrand", { name: pack.name, accounts: parsed, edit: { speed: n, noRepeat } });
    setFault(r.ok ? "" : r.error.message);
  };
  return (
    <form
      className="kn-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label>
        Provider accounts (provider: account, …)
        <input className="kn-in" value={accounts} onChange={(e) => setAccounts(e.target.value)} placeholder="provider: account" />
      </label>
      <span className="row">
        <label>
          Cut speed
          <input className="kn-in" type="number" step="0.01" value={speed} onChange={(e) => setSpeed(e.target.value)} />
        </label>
        <label className="kn-check-row">
          <input type="checkbox" checked={noRepeat} onChange={(e) => setNoRepeat(e.target.checked)} /> a library file is used once per brand
        </label>
      </span>
      {fault ? <div className="kn-fault">{fault}</div> : null}
      <div className="row">
        <button className="kn-btn" type="submit">Save settings</button>
      </div>
    </form>
  );
}

function FactForm({ brand, product }: { brand: string; product: string }) {
  const [key, setKey] = useState<FactKey>("label.line");
  const [text, setText] = useState("");
  const [ratio, setRatio] = useState("");
  const [against, setAgainst] = useState<(typeof SIZE_AGAINST)[number]>("hand");
  const [from, setFrom] = useState("");
  const [path, setPath] = useState("");
  const [validFrom, setValidFrom] = useState("");
  const [fault, setFault] = useState("");
  const add = async () => {
    const value = key === "size.ratio" ? { ratio: Number(ratio), against } : text;
    const evidence = from.trim() ? { from: from.trim(), ...(path.trim() ? { path: path.trim() } : {}), ...(validFrom.trim() ? { validFrom: validFrom.trim() } : {}) } : undefined;
    const r = await run("knowledge.addFact", { brand, product, key, value, ...(evidence ? { evidence } : {}) });
    if (r.ok) {
      setText("");
      setRatio("");
      setFault("");
    } else setFault(r.error.detail ? `${r.error.message} ${r.error.detail}` : r.error.message);
  };
  return (
    <form
      className="kn-form"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <span className="row">
        <select className="kn-sel" value={key} onChange={(e) => setKey(e.target.value as FactKey)} aria-label="Fact">
          {FACT_KEYS.map((k) => <option key={k}>{k}</option>)}
        </select>
        {key === "size.ratio" ? (
          <>
            <input className="kn-in" type="number" step="0.01" placeholder="ratio, e.g. 0.4" value={ratio} onChange={(e) => setRatio(e.target.value)} aria-label="Ratio" />
            <select className="kn-sel" value={against} onChange={(e) => setAgainst(e.target.value as typeof against)} aria-label="Against">
              {SIZE_AGAINST.map((k) => <option key={k}>{k}</option>)}
            </select>
          </>
        ) : (
          <input className="kn-in" placeholder={key === "label.line" ? "the exact printed line" : "the fact"} value={text} onChange={(e) => setText(e.target.value)} aria-label="Value" />
        )}
      </span>
      <span className="row">
        <input className="kn-in" placeholder="evidence: from whom" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Evidence from" />
        <input className="kn-in" placeholder="photo path" value={path} onChange={(e) => setPath(e.target.value)} aria-label="Evidence photo" />
        <input className="kn-in" placeholder="valid from YYYY-MM-DD" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} aria-label="Valid from" />
      </span>
      {fault ? <div className="kn-fault">{fault}</div> : null}
      <div className="row">
        <button className="kn-btn" type="submit">Add fact (a proposal)</button>
      </div>
    </form>
  );
}

function FactRow({ brand, product, fact }: { brand: string; product: string; fact: ProductFact }) {
  const usable = factUsable(fact);
  const confirm = async () => {
    let evidence: FactEvidence | undefined;
    if (!fact.evidence) {
      const from = await promptDialog({ title: "Evidence for this fact", label: "Who gave it? (the client, the owner, a measurement)", okLabel: "Next" });
      if (!from || !from.trim()) return;
      const path = await promptDialog({ title: "Evidence for this fact", label: "Which photo shows it? (a path; leave empty if none)", okLabel: "Confirm" });
      if (path === null) return;
      evidence = { from: from.trim(), ...(path.trim() ? { path: path.trim() } : {}) };
    }
    await run("knowledge.confirmFact", { brand, product, factId: fact.id, ...(evidence ? { evidence } : {}) });
  };
  return (
    <div className="kn-fact">
      <span className="kn-tag">{fact.key}</span>
      <span className="t">{valueText(fact.value)}</span>
      <span className="m">{fact.evidence ? evidenceText(fact.evidence) : <span className="kn-tag needs">needs evidence</span>}</span>
      <span className={`kn-tag ${fact.status === "confirmed" ? "active" : "proposed"}`}>{fact.status}</span>
      {usable ? <span className="kn-tag active">drives checks</span> : null}
      {fact.status === "proposed" ? <button className="kn-btn" onClick={() => void confirm()}>Confirm</button> : null}
    </div>
  );
}

function ProductBlock({ pack, product }: { pack: BrandPack; product: Product }) {
  const [adding, setAdding] = useState(false);
  return (
    <section className="kn-group">
      <h3>
        {product.name} <span className="kn-count">{product.facts.length} fact{product.facts.length === 1 ? "" : "s"}</span>
      </h3>
      {product.facts.length === 0 ? <div className="kn-note">No facts yet.</div> : product.facts.map((f) => <FactRow key={f.id} brand={pack.id} product={product.id} fact={f} />)}
      {adding ? <FactForm brand={pack.id} product={product.id} /> : null}
      <div className="row">
        <button className="kn-btn" onClick={() => setAdding(!adding)}>{adding ? "Close" : "Add a fact…"}</button>
      </div>
    </section>
  );
}

export function BrandsView() {
  const version = useKnowledgeUi((s) => s.version);
  const brandId = useKnowledgeUi((s) => s.brandId);
  const setBrandId = useKnowledgeUi((s) => s.setBrandId);
  const [packs, setPacks] = useState<BrandPack[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void dispatch("knowledge.brands", { limit: 500 }, { source: "ui" }).then((r) => {
      if (!live) return;
      if (r.ok) {
        setPacks((r.value as Page<BrandPack>).items);
        setError("");
      } else setError(r.error.message);
    });
    return () => {
      live = false;
    };
  }, [version]);
  const pack = useMemo(() => packs?.find((p) => p.id === brandId) ?? packs?.[0] ?? null, [packs, brandId]);

  const addBrand = async () => {
    const name = await promptDialog({ title: "A new brand", label: "The brand's name", okLabel: "Add" });
    if (!name || !name.trim()) return;
    const r = await run("knowledge.setBrand", { name: name.trim() });
    if (r.ok) setBrandId((r.value as { id: string }).id);
  };
  const addProduct = async () => {
    if (!pack) return;
    const name = await promptDialog({ title: `A product of ${pack.name}`, label: "The product's name", okLabel: "Add" });
    if (name && name.trim()) await run("knowledge.addProduct", { brand: pack.id, name: name.trim() });
  };

  return (
    <div className="kn-body">
      <div className="kn-list kn-brands">
        {error ? <div className="kn-empty kn-fault">{error}</div> : packs === null ? <div className="kn-empty">Reading the brands…</div> : packs.length === 0 ? <div className="kn-empty">No brands yet.</div> : packs.map((p) => {
          const facts = p.products.flatMap((x) => x.facts);
          const needs = facts.filter((f) => !f.evidence).length;
          return (
            <div key={p.id} className={`kn-row ${pack?.id === p.id ? "focus" : ""}`} onClick={() => setBrandId(p.id)}>
              <span className="t">{p.name}</span>
              <span className="m">{p.products.length} product{p.products.length === 1 ? "" : "s"} · {facts.length} fact{facts.length === 1 ? "" : "s"}</span>
              {needs ? <span className="kn-tag needs">{needs} need evidence</span> : null}
            </div>
          );
        })}
        <div className="row kn-pad">
          <button className="kn-btn" onClick={() => void addBrand()}>Add a brand…</button>
        </div>
      </div>
      {pack ? (
        <div className="kn-detail kn-wide">
          <h3>{pack.name}</h3>
          <Settings pack={pack} />
          {pack.products.map((p) => <ProductBlock key={p.id} pack={pack} product={p} />)}
          <div className="row">
            <button className="kn-btn" onClick={() => void addProduct()}>Add a product…</button>
          </div>
        </div>
      ) : (
        <div className="kn-detail"><div className="kn-empty">Add a brand to keep its product truth.</div></div>
      )}
    </div>
  );
}
