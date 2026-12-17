/**
 * The Knowledge tab's first body: it says what the tab is for. The record
 * list — facts, rules and lessons, the inbox of proposed ones — replaces it
 * in a later step.
 */
export function KnowledgePlaceholder() {
  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 18, background: "var(--bg)", color: "var(--text)", fontFamily: "var(--font-ui)" }}>
      <h2 style={{ margin: "0 0 6px", fontFamily: "var(--font-head)", fontSize: 18, fontWeight: 600 }}>Knowledge</h2>
      <p style={{ margin: 0, color: "var(--text-dim)" }}>
        The facts, rules and lessons of ad production, each with its scope and what enforces it. Knowledge arrives in the next step.
      </p>
    </div>
  );
}
