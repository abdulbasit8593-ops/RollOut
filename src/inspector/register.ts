/**
 * The Inspector's registrations (FP1-2): the core `canvas-right` panel and
 * its five core sections + the two adjust-tab placeholders, at module
 * evaluation (imported by hostWiring BEFORE the plugins activate, so the
 * panel sits left of the Terminal). Every guard below makes a second
 * evaluation (HMR) a no-op instead of a duplicate-id error.
 */
import { listPanels, registerPanel } from "../kernel/registry/ui";
import { listAdjustTabs, listInspectorSections, registerAdjustTab, registerInspectorSection } from "../kernel/registry/inspectorSections";
import { getNodeType } from "../kernel/registry/nodeTypes";
import { InspectorPanel } from "./InspectorPanel";
import { SpeedSection } from "./sections/speed";
import { AdjustSection } from "./sections/adjust";
import { TagsSection } from "./sections/tags";
import { BasicTab } from "./grade/BasicTab";
import { HslTab } from "./grade/HslTab";
import { NameInfoSection } from "./sections/nameInfo";
import { ProvenanceSection } from "./sections/provenance";

if (!listPanels("canvas-right").some((p) => p.id === "inspector")) {
  registerPanel({ id: "inspector", slot: "canvas-right", component: InspectorPanel, pluginId: "core" });
}

const have = new Set(listInspectorSections().map((s) => s.id));
const section = (s: Parameters<typeof registerInspectorSection>[0]) => {
  if (!have.has(s.id)) registerInspectorSection(s);
};
// 2026-09-16: the core Edit tab is retired — trimming lives on the canvas timeline (the Studio's strip under the canvas), the speed in the Adjust panel
// FP3-1: the grade lives in the Adjust panel (tab "adjust"), left of the preview
// FP1-3: enableToggle documents the bypass checkbox the section renders in its own header row (adjust.setEnabled)
section({ id: "adjust", tab: "adjust", order: 0, appliesTo: { dataTypes: ["media"] }, title: "Adjust", enableToggle: true, component: AdjustSection });
section({ id: "speed", tab: "adjust", order: 10, appliesTo: { dataTypes: ["video"] }, title: "Speed", component: SpeedSection });
section({ id: "name-info", tab: "details", order: 0, appliesTo: { predicate: () => true }, title: "Name & info", component: NameInfoSection });
// 2026-09-16: #tags and @categories on any media node, mirrored to its Library twin
section({ id: "tags", tab: "details", order: 5, appliesTo: { dataTypes: ["media", "audio"] }, title: "Tags & categories", component: TagsSection });
// result cards, decided from the manifest category — no type literal
section({ id: "provenance", tab: "details", order: 10, appliesTo: { predicate: (n) => getNodeType(n.type)?.category === "results" }, title: "Provenance", component: ProvenanceSection });
// FP1-6: the Details / Library section is the Library PLUGIN's contribution now (ctx.inspector.registerSection)

const tabs = new Set(listAdjustTabs().map((t) => t.id));
// FP1-3: the two core adjust tabs (Curves / Color wheel / Mask stay contributions for later)
if (!tabs.has("basic")) registerAdjustTab({ id: "basic", title: "Basic", order: 0, component: BasicTab });
if (!tabs.has("hsl")) registerAdjustTab({ id: "hsl", title: "HSL", order: 10, component: HslTab });
