/** Small transient messages (ignored files, copied path, ...). Since Phase 12
 *  a toast may carry ONE action button — clicking it also dismisses. */
import { useApp } from "../state/appStore";

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  if (toasts.length === 0) return null;
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          {t.text}
          {t.action && (
            <button
              className="toast-action"
              onClick={() => {
                useApp.getState().dismissToast(t.id);
                t.action!.run();
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
