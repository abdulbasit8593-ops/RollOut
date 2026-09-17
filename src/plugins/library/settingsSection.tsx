/** Library hygiene — the Settings card (a plugin contribution since FP1-6: `activate` registers it through ctx.settingsSections; the store loads lazily). */
import { confirmDialog } from "../../ui/dialogs";
export function LibraryHygiene() {
  return (
    <div className="set-block">
      <div className="set-row">
        <button className="panel-btn" onClick={() => void import("./libraryStore").then(({ useLibrary }) => useLibrary.getState().purgeOffline())}>
          Remove offline items
        </button>
        <button
          className="panel-btn"
          title="Thumbnails made before FP2-0 are 340 px — make them all again at 1280 px (reads every clip once; the Processes tab shows progress)"
          onClick={() => void import("./libraryStore").then(({ useLibrary }) => useLibrary.getState().regenerateThumbnails())}
        >
          Regenerate thumbnails
        </button>
        <button
          className="panel-btn danger"
          onClick={() => {
            void confirmDialog({ title: "Reset the entire library?", message: "Items and directories are removed. Files on disk are untouched.", okLabel: "Reset", danger: true }).then((ok) => ok && void import("./libraryStore").then(({ useLibrary }) => useLibrary.getState().resetLibrary()));
          }}
        >
          Reset library
        </button>
        <button className="panel-btn" title="Dev: prove the grid at scale" onClick={() => void import("./libraryStore").then(({ useLibrary }) => useLibrary.getState().seedFake(5000))}>
          Seed 5,000 test items
        </button>
      </div>
      <div className="lib-note">Offline items are files the library once knew that are no longer on disk. Removing a directory already purges its items.</div>
    </div>
  );
}
