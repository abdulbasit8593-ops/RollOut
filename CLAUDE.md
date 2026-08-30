# Working agreements for Claude Code in this repo
- Read docs/architecture/00-START-HERE.md and docs/BCV_PLATFORM_PROMPT.md before
  structural work. Guide is dated 2026-08-22 (updated per phase); code wins over docs.
  docs/BCV_PREFLIGHT.md records the code-level verification of the platform prompt.
- Gates: `npm run check` before every commit; `npm run build` before ending a
  session. Vitest is Node — kernel code never touches DOM/Tauri directly.
- After Phase 2: ALL user-initiated mutations go through dispatch(). New user
  actions = commands with zod schemas (src/commands/defs/, catalog in
  docs/handbook/command-catalog.md; exempt classes listed in docs/handbook/commands.md). After Phase 5: media moves as
  MediaHandles only — bytes are written once; events/commands never carry
  Blobs; nothing fetch()es whole media for display. After Phase 7: a tab, panel,
  overlay, theme, setting or node type is a plugin CONTRIBUTION through the
  PluginContext (never a literal in TopBar/BrollCanvasApp/appStore); settings are
  declared in manifests and secrets go only through `secrets.set` (the keychain in
  Tauri, the warned fallback elsewhere — never in an event, log or snapshot); a new
  colour is a token in `:root` + `DEFAULT_TOKENS` (the theme gate inside `npm run
  check` refuses a raw literal); a money-path setting is `dangerous` and only the
  Settings tab may set its dangerous value.
- Plugins sign the citizenship contract: pluginId-stamped logs, kernel-guaranteed
  run status, docs/index.md in Agent-Skills format. Use the bcv-plugin-author
  skill's scaffold for every new plugin.
- Undo: one user action = one snapshot; background patches never snapshot.
- Persistence: saved-shape changes bump SCHEMA_VERSION with migration + test in the
  same commit. Never delete user data.
- Ask first: WIRE_MODEL / flowConfig.testMode / FlowPilot wire changes; data
  deletion; security posture (ACL, gateway auth, secrets); new dependencies beyond
  the prompt's list; changing an invariant; skipping a gate (spec §0 item 5 and
  §0.1). Decide everything else yourself and record it in the decision log
  (docs/architecture/17-kernel-and-plugins.md).
- Keep current, unprompted, every phase: docs/architecture, docs/handbook, the Docs
  Hub content, .claude/skills (run scripts/sync-skills.mjs once it exists), this file.
- Small commits: `phase-N: <what> (<why>)`.
