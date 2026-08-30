/**
 * Markdown → React WITHOUT innerHTML (Phase 8, K11): `marked` only LEXES the
 * text into a token tree; this file walks that tree into plain
 * `{ tag, props, children }` nodes (pure — tested in Node) and then into
 * React elements. Raw HTML tokens become visible TEXT, so a document can
 * never inject a script — safe by construction, no sanitizer needed. Images
 * render as their alt text (the docs are prose; a real asset story is Phase 9+).
 */
import { createElement, Fragment, type MouseEvent, type ReactNode } from "react";
import { lexer, type Token, type Tokens } from "marked";
import { slugify } from "../../kernel/docs/docsIndex";

export type MdNode = string | { tag: string; props: Record<string, string | undefined>; children: MdNode[] };

const el = (tag: string, props: Record<string, string | undefined>, children: MdNode[]): MdNode => ({ tag, props, children });

/** The lexer escapes these in text tokens; render them back as characters. */
const decode = (s: string): string =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

function inline(tokens: Token[] | undefined, out: MdNode[]): void {
  for (const t of tokens ?? []) {
    switch (t.type) {
      case "text": {
        const tt = t as Tokens.Text;
        if (tt.tokens && tt.tokens.length > 0) inline(tt.tokens, out);
        else out.push(decode(tt.text));
        break;
      }
      case "escape":
        out.push((t as Tokens.Escape).text);
        break;
      case "codespan":
        out.push(el("code", { className: "md-codespan" }, [decode((t as Tokens.Codespan).text)]));
        break;
      case "strong": {
        const kids: MdNode[] = [];
        inline((t as Tokens.Strong).tokens, kids);
        out.push(el("b", {}, kids));
        break;
      }
      case "em": {
        const kids: MdNode[] = [];
        inline((t as Tokens.Em).tokens, kids);
        out.push(el("i", {}, kids));
        break;
      }
      case "del": {
        const kids: MdNode[] = [];
        inline((t as Tokens.Del).tokens, kids);
        out.push(el("s", {}, kids));
        break;
      }
      case "link": {
        const lk = t as Tokens.Link;
        const kids: MdNode[] = [];
        inline(lk.tokens, kids);
        out.push(el("a", { className: "md-link", href: lk.href, title: lk.title ?? undefined }, kids));
        break;
      }
      case "image":
        out.push(el("i", { className: "md-image-alt" }, [`[image: ${decode((t as Tokens.Image).text) || "untitled"}]`]));
        break;
      case "br":
        out.push(el("br", {}, []));
        break;
      case "html":
        out.push(decode((t as Tokens.HTML).text)); // raw HTML is TEXT here — never markup
        break;
      default:
        out.push(decode((t as { raw?: string }).raw ?? ""));
    }
  }
}

function blocks(tokens: Token[], out: MdNode[], slugs: Map<string, number>): void {
  for (const t of tokens) {
    switch (t.type) {
      case "space":
      case "def":
        break;
      case "heading": {
        const h = t as Tokens.Heading;
        const depth = Math.min(h.depth, 4);
        let slug = slugify(h.text);
        const n = (slugs.get(slug) ?? 0) + 1;
        slugs.set(slug, n);
        if (n > 1) slug = `${slug}-${n}`;
        const kids: MdNode[] = [];
        inline(h.tokens, kids);
        out.push(el(`h${depth}`, { className: `md-h${depth}`, id: slug }, kids));
        break;
      }
      case "paragraph": {
        const kids: MdNode[] = [];
        inline((t as Tokens.Paragraph).tokens, kids);
        out.push(el("p", { className: "md-p" }, kids));
        break;
      }
      case "code": {
        const c = t as Tokens.Code;
        out.push(el("pre", { className: "md-code", "data-lang": c.lang || undefined }, [decode(c.text)]));
        break;
      }
      case "blockquote": {
        const kids: MdNode[] = [];
        blocks((t as Tokens.Blockquote).tokens, kids, slugs);
        out.push(el("blockquote", { className: "md-quote" }, kids));
        break;
      }
      case "list": {
        const l = t as Tokens.List;
        const items = l.items.map((it) => {
          const kids: MdNode[] = [];
          blocks(it.tokens, kids, slugs);
          return el("li", {}, kids);
        });
        out.push(el(l.ordered ? "ol" : "ul", { className: "md-list" }, items));
        break;
      }
      case "table": {
        const tb = t as Tokens.Table;
        const cell = (c: Tokens.TableCell, tag: "th" | "td", key: string) => {
          const kids: MdNode[] = [];
          inline(c.tokens, kids);
          return el(tag, { key }, kids);
        };
        const head = el("thead", {}, [el("tr", {}, tb.header.map((c, i) => cell(c, "th", `h${i}`)))]);
        const body = el("tbody", {}, tb.rows.map((row, r) => el("tr", { key: `r${r}` }, row.map((c, i) => cell(c, "td", `c${i}`)))));
        out.push(el("table", { className: "md-table" }, [head, body]));
        break;
      }
      case "hr":
        out.push(el("hr", { className: "md-hr" }, []));
        break;
      case "html":
        out.push(el("p", { className: "md-p" }, [decode((t as Tokens.HTML).text)])); // shown, never executed
        break;
      case "text": {
        const kids: MdNode[] = [];
        inline([t], kids);
        out.push(el("p", { className: "md-p" }, kids));
        break;
      }
      default: {
        const raw = (t as { raw?: string }).raw;
        if (raw) out.push(el("p", { className: "md-p" }, [raw]));
      }
    }
  }
}

/** Pure: markdown → the node tree (what the tests inspect). */
export function markdownToTree(md: string): MdNode[] {
  const out: MdNode[] = [];
  blocks(lexer(md, { gfm: true }), out, new Map());
  return out;
}

function toReact(node: MdNode, key: number, onLink: (href: string) => void): ReactNode {
  if (typeof node === "string") return node;
  const { tag, props, children } = node;
  const kids = children.map((c, i) => toReact(c, i, onLink));
  if (tag === "a") {
    const href = props.href ?? "";
    return createElement("a", { key, className: props.className, title: props.title, href, onClick: (e: MouseEvent) => { e.preventDefault(); onLink(href); } }, ...kids);
  }
  return createElement(tag, { key, ...props }, ...(kids.length > 0 ? kids : [undefined]));
}

/** The rendered document body; every link goes through onLink (in-hub, anchor or external). */
export function MarkdownView({ body, onLink }: { body: string; onLink: (href: string) => void }) {
  return createElement(Fragment, null, ...markdownToTree(body).map((n, i) => toReact(n, i, onLink)));
}
