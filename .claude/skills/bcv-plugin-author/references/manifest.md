# Manifest shapes (verbatim from docs/BCV_PLATFORM_PROMPT.md P1.6, v2.1) — these TypeScript shapes land in Phase 1 (src/kernel/protocol/manifests.ts)

**P1.6 — `manifests.ts`.** `DataTypeManifest`, `PortSpec {id, dataType,
direction, capacity: 1|"many", label, system?}`, `NodeTypeManifest {id, name,
category, ports, defaults, agent:{description, paramsHint?}, ui:{component,
minimapColor?}}`, `SettingSpec {key, type:"string"|"number"|"boolean"|"enum"|"secret",
label, description, required?, default?, options?}`, `DocsManifest {entry:
"docs/index.md", title}`, `PluginManifest {id, name, version, apiVersion:1,
trust:"core"|"trusted", contributes:{commands?, tabs?, nodeTypes?, dataTypes?,
themes?, settings?: SettingSpec[], docs?: DocsManifest, settingsSections?}}`.
Zod-validate everything; validation errors must name the field and the fix.

