/**
 * The Settings tab (a core plugin since Phase 7): the registered settings
 * SECTIONS, in order — each in its own card with the title the registry
 * carries (a section component draws NO title of its own), a sticky list of
 * sections on the left that scrolls to and tracks them, and a bounded content
 * column so forms never stretch across a 4K window. The Documents extras, the
 * shortcut editor and the library hygiene register themselves from their
 * slices through the kernel service; the Plugins card and the Danger zone
 * come from this plugin.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentType } from "react";
import { GearSixIcon } from "@phosphor-icons/react/dist/csr/GearSix";
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning";
import { listSettingsSections, subscribeSettingsSections } from "../../kernel/registry/settingsSections";

const DANGER_ID = "danger-zone";

export function SettingsView() {
  const sections = useSyncExternalStore(subscribeSettingsSections, listSettingsSections, listSettingsSections);
  const mainRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string | null>(null);

  // scroll spy: the section whose top is nearest the reading line (a third of the way down the view)
  const spy = useCallback(() => {
    const main = mainRef.current;
    if (!main) return;
    const line = main.getBoundingClientRect().top + main.clientHeight * 0.3;
    let best: string | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const el of main.querySelectorAll<HTMLElement>("[data-section]")) {
      const r = el.getBoundingClientRect();
      const d = r.top <= line ? line - r.top : (r.top - line) * 4; // a section above the line wins over one just below it
      if (d < bestDist) {
        bestDist = d;
        best = el.dataset.section ?? null;
      }
    }
    setActive(best);
  }, []);
  useEffect(() => {
    spy();
    const main = mainRef.current;
    if (!main) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(spy);
    };
    main.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      main.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [spy, sections]);

  const jump = (id: string) => document.getElementById(`set-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div className="settings-page">
      <nav className="settings-nav" aria-label="Settings sections">
        <div className="settings-nav-title with-glyph">
          <GearSixIcon size={18} weight="fill" /> Settings
        </div>
        {sections.map((s) => (
          <button key={s.id} className={`settings-nav-item ico-btn${active === s.id ? " on" : ""}${s.id === DANGER_ID ? " danger" : ""}`} onClick={() => jump(s.id)}>
            {s.id === DANGER_ID && <WarningIcon size={12} weight={active === s.id ? "fill" : "regular"} />}
            {s.title}
          </button>
        ))}
      </nav>
      <div className="settings-main" ref={mainRef}>
        <div className="settings-column">
          {sections.map((s) => {
            const Comp = typeof s.component === "function" ? (s.component as ComponentType) : null;
            if (!Comp) return null;
            return (
              <section key={s.id} id={`set-${s.id}`} data-section={s.id} className={`set-section${s.id === DANGER_ID ? " danger" : ""}`}>
                <header className="set-section-head">
                  <h2 className="set-section-title">{s.title}</h2>
                  {s.pluginId !== "core" && <span className="set-section-owner" title="the plugin that added this section">{s.pluginId}</span>}
                </header>
                <div className="set-section-body">
                  <Comp />
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
