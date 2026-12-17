/** The Knowledge tab's styles: only `var(--…)` tokens, never a colour literal. Rendered once inside the view. */
export const KNOWLEDGE_CSS = `
.kn { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--bg); color: var(--text); font-family: var(--font-ui); font-size: 13px; }
.kn-head { display: flex; align-items: center; gap: 12px; padding: 10px 16px; border-bottom: 1px solid var(--border); }
.kn-head h2 { margin: 0; font-family: var(--font-head); font-size: 16px; font-weight: 600; color: var(--text-bright); }
.kn-count { color: var(--text-dim); flex: 1; }
.kn-note { color: var(--text-dim); padding: 4px 16px; }
.kn-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 8px 16px; border-bottom: 1px solid var(--border); }
.kn-tabs { display: flex; gap: 2px; }
.kn-btn, .kn-in, .kn-sel, .kn-area { background: var(--bg-well); color: var(--text); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 4px 10px; font-size: 12px; }
.kn-btn { cursor: pointer; }
.kn-btn:hover:not(:disabled) { border-color: var(--border-strong); background: var(--panel); }
.kn-btn:disabled { opacity: 0.45; cursor: default; }
.kn-btn.on { background: var(--accent-soft); border-color: var(--border-strong); color: var(--text-bright); }
.kn-btn.primary { background: var(--accent); color: var(--text-on-accent); border-color: var(--accent); }
.kn-btn.danger { color: var(--danger); }
.kn-in { min-width: 180px; }
.kn-area { width: 100%; box-sizing: border-box; font-family: var(--font-mono); resize: vertical; }
.kn-body { flex: 1; min-height: 0; display: flex; }
.kn-list { flex: 1; min-width: 0; overflow-y: auto; border-right: 1px solid var(--border); }
.kn-row { height: 44px; box-sizing: border-box; display: flex; align-items: center; gap: 8px; padding: 0 12px; border-bottom: 1px solid var(--bg-sunken); cursor: pointer; }
.kn-row:hover { background: var(--bg-well); }
.kn-row.focus { background: var(--panel); }
.kn-row .t { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text-bright); }
.kn-row .m { color: var(--text-dim); font-size: 11px; white-space: nowrap; }
.kn-tag { border: 1px solid var(--border); border-radius: var(--radius-pill); padding: 1px 8px; font-size: 11px; color: var(--text-soft); white-space: nowrap; }
.kn-tag.proposed { color: var(--warn); }
.kn-tag.active { color: var(--ok); }
.kn-tag.conflict { color: var(--danger); }
.kn-tag.dropped, .kn-tag.replaced { color: var(--text-muted); }
.kn-detail { width: 420px; flex: none; overflow-y: auto; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.kn-detail h3 { margin: 0; font-size: 14px; color: var(--text-bright); }
.kn-detail label { display: flex; flex-direction: column; gap: 3px; color: var(--text-dim); font-size: 11px; }
.kn-detail .row { display: flex; gap: 8px; }
.kn-detail .row > * { flex: 1; min-width: 0; }
.kn-quote { border-left: 2px solid var(--border-strong); padding: 2px 10px; color: var(--text-soft); margin: 0; }
.kn-quote small { display: block; color: var(--text-muted); }
.kn-fault { color: var(--danger); }
.kn-empty { padding: 24px 16px; color: var(--text-dim); }
.kn-checks { border-top: 1px solid var(--border); padding: 10px 16px; max-height: 32%; overflow-y: auto; }
.kn-checks h3 { margin: 0 0 6px; font-size: 13px; color: var(--text-bright); }
.kn-check { padding: 4px 0; border-bottom: 1px solid var(--bg-sunken); }
.kn-check b { color: var(--text-bright); font-weight: 600; }
.kn-check div { color: var(--text-dim); font-size: 12px; }
.kn-pane { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 0 12px; }
.kn-group { margin: 8px 16px; padding: 8px 12px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg-well); display: flex; flex-direction: column; gap: 6px; }
.kn-group h3 { margin: 0; font-size: 13px; color: var(--text-bright); display: flex; gap: 8px; align-items: center; }
.kn-member, .kn-fact { display: flex; align-items: center; gap: 8px; min-height: 30px; border-top: 1px solid var(--bg-sunken); padding-top: 4px; }
.kn-member code { font-family: var(--font-mono); color: var(--text); }
.kn-fact .t { flex: 1; min-width: 0; color: var(--text-bright); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kn-fact .m { color: var(--text-dim); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 40%; }
.kn-link { background: none; border: none; padding: 0; color: var(--text-bright); cursor: pointer; text-align: left; flex: 1; min-width: 0; font-size: 12px; }
.kn-link:hover { text-decoration: underline; }
.kn-tag.needs { color: var(--warn); border-color: var(--warn); }
.kn-form { display: flex; flex-direction: column; gap: 6px; }
.kn-form label { display: flex; flex-direction: column; gap: 3px; color: var(--text-dim); font-size: 11px; flex: 1; }
.kn-form .row, .kn-group .row, .kn-pad.row { display: flex; gap: 8px; align-items: flex-end; }
.kn-form .row > * { min-width: 0; }
.kn-check-row { flex-direction: row !important; align-items: center; gap: 6px !important; }
.kn-pad { padding: 8px 12px; }
.kn-brands { flex: 0 0 280px; }
.kn-detail.kn-wide { flex: 1; width: auto; }
`;
