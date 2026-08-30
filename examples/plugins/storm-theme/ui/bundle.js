// Storm — a deep-blue theme for B-Roll Canvas. The whole plugin is this ONE
// self-contained ES module: no imports of other files (a relative import
// cannot resolve from the loader), no bare `import "react"` (a theme needs
// none of it). The host calls activate(ctx) after the user consents; the
// registered theme is cleaned up automatically when the plugin is disabled
// or uninstalled — and if Storm was the active theme, the default returns.
export function activate(ctx) {
  ctx.themes.register({
    id: "storm",
    name: "Storm (deep blue)",
    tokens: {
      "--bg": "#0b1020",
      "--bg-deep": "#070b18",
      "--bg-sunken": "#0e142a",
      "--bg-well": "#101736",
      "--panel": "#121a33",
      "--panel-2": "#16203f",
      "--panel-3": "#1b264a",
      "--border": "#26325c",
      "--border-2": "#2e3c6e",
      "--border-strong": "#3b4c8a",
      "--scrollbar": "#2a3560",
      "--accent": "#5b8cff",
      "--accent-lit": "#8db1ff",
      "--accent-soft": "#3f66c4",
      "--edge": "#5b6f9e",
      "--edge-default": "#4a5c8b",
      "--grid-dot": "#1c2647",
      "--minimap-bg": "#0b1020",
    },
  });
  ctx.log.info("Storm ready — pick it in Settings → Theme");
}
