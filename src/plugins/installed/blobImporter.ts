/**
 * The bundle importer (Phase 8, K1): bundle source → Blob → object URL →
 * dynamic import(). A blob: URL is same-origin everywhere, so this works
 * identically on the dev origin (localhost:5173), the release origin
 * (tauri.localhost) and in the plain browser — the asset protocol is never
 * involved, and a future CSP only needs `script-src blob:`. Every call makes
 * a FRESH URL, which is exactly what hot reload needs (an ES module cannot be
 * unloaded; the old instance just goes unreferenced).
 */
export async function importBundleFromSource(code: string, id: string): Promise<Record<string, unknown>> {
  const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  try {
    return (await import(/* @vite-ignore */ url)) as Record<string, unknown>;
  } catch (e) {
    throw new Error(`dynamic import of the "${id}" bundle failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    URL.revokeObjectURL(url);
  }
}
