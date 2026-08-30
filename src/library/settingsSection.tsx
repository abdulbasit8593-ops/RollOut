/** Library hygiene as a settings section (Phase 7) — registered through the kernel service by the library slice; the store loads lazily. */
import { registerSettingsSection } from "../kernel/registry/settingsSections";

function LibraryHygiene() {
  return (
    <div className="set-block">
      <div className="set-title">Library hygiene</div>
      <div className="set-row">
        <button className="panel-btn" onClick={() => void import("./libraryStore").then(({ useLibrary }) => useLibrary.getState().purgeOffline())}>
          Remove offline items
        </button>
        <button
          className="panel-btn danger"
          onClick={() => {
            if (confirm("Reset the entire library? Items and directories are removed (files on disk are untouched).")) void import("./libraryStore").then(({ useLibrary }) => useLibrary.getState().resetLibrary());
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

registerSettingsSection({ id: "library-hygiene", title: "Library hygiene", order: 40, component: LibraryHygiene });
