/**
 * FR-AGT-07: every error the agent door answers has ONE shape — what happened (`code`, `message`, `detail`), what it
 * means (`meaning`), what to do next (`next`, naming a tool or command) and whether anything was charged (`charged`).
 * A thrower that knows the next step says it (KernelError's 4th argument); this table fills the rest by code. Pure.
 */
import type { Charged } from "../protocol/errors";

/** What goes back to the agent for a failure (inside AgentResponseBody, or as a failed dispatch's value). */
export interface AgentErrorBody {
  code: string;
  message: string;
  detail?: string;
  /** what it means, one sentence */
  meaning: string;
  /** what to do next, one sentence naming a tool or command */
  next: string;
  /** whether anything was charged at a provider */
  charged: Charged;
}

export interface ErrorGuide {
  meaning: string;
  next: string;
}

/** By code: every soft code of the Terminal plus the door's own codes. A code not listed gets FALLBACK_GUIDE. */
export const ERROR_GUIDE: Readonly<Record<string, ErrorGuide>> = {
  // the soft codes: the caller asked for something that cannot be done as asked — nothing broke
  NOT_AVAILABLE: { meaning: "The command cannot run in the app's current state (no project or canvas open, a plugin or worker off, or the desktop app needed).", next: "Call get_state to see what is open, then open what the error names (dispatch project.enter) and retry." },
  BAD_PARAMS: { meaning: "The params do not match the command's schema, or a required one is missing.", next: "Read the command's params with describe_command and dispatch again with the fields it names." },
  UNKNOWN_COMMAND: { meaning: "No command has that name.", next: "Call list_commands (or list_commands { namespace }) and use a name it lists." },
  NOT_FOUND: { meaning: "The id or name does not point at anything in the open project.", next: "List what exists first (get_graph, plan.list, library.list, docs_list) and use an id from that answer." },
  REJECTED: { meaning: "The app refused the request as it stands; nothing changed.", next: "Read the message and detail, change the request, or leave the step to a person." },
  SINGLE_CANVAS: { meaning: "The project's last canvas cannot be removed.", next: "Create another canvas first (dispatch workspace.createCanvas), then retry." },
  EMPTY_CLIPBOARD: { meaning: "There is nothing on the clipboard to paste.", next: "Copy something first (dispatch canvas.copySelection), then paste." },
  CATEGORY_DISABLED: { meaning: "That kind of card is switched off in this project's category.", next: "Pick another node type (describe_node_types) or ask a person to change the category." },
  NOT_A_GENERATOR: { meaning: "The card is not a generator, so it cannot run a generation.", next: "Use a generator card's id (get_graph shows each card's type)." },
  EMPTY_DOC: { meaning: "The document has no lines to work on.", next: "Add the script first (dispatch docs.importText), then retry." },
  WRONG_PROJECT: { meaning: "The call names a project that is not the open one, so nothing ran.", next: "Call get_state for the open project's id; open the project you meant with dispatch project.enter, or name the open one." },
  UNSUPPORTED_ITEM: { meaning: "That item cannot be used this way.", next: "Check the item's kind with library.get and pick one this command accepts." },
  UNSUPPORTED_NODE: { meaning: "That card cannot be used this way (wrong kind, or not ready yet).", next: "Check the card with get_graph (type, mediaReady) and use a card this command accepts." },
  NOT_READY: { meaning: "Something this step needs is not done yet (a gate, a probe, a person's approval).", next: "Call get_state or plan.stage to see what is waiting, then retry once it is done." },
  NO_CANVAS_VIEW: { meaning: "The canvas view is not on screen, so a view command has nothing to act on.", next: "Show the canvas first (dispatch view.set { view: \"canvas\" }), then retry." },
  NO_SELECTION: { meaning: "Nothing is selected, and this command acts on the selection.", next: "Select first (dispatch nav.select { nodeIds }) or pass the ids the command takes." },
  PROJECT_OPEN: { meaning: "That project is open right now, so this cannot be done to it.", next: "Leave the project first (dispatch project.leave), then retry." },
  BUSY: { meaning: "Something is already working on that (a run on the card, another agent's claim, a send in flight).", next: "Wait for it (the notices tool with wait, or get_runs), then retry." },
  DERIVED_CANVAS: { meaning: "This canvas is drawn from a plan, so cards and arrows are not added or removed on it.", next: "Change the plan instead (dispatch plan.patch); the app redraws the canvas." },
  NEEDS_APPROVAL: { meaning: "The command costs money and no amount a person approved covers it; nothing was spent.", next: "Ask a person to approve the amount in the detail (they use spend.approve), then retry; spend.list shows what is left." },
  // the door's own codes
  FORBIDDEN: { meaning: "This caller may not run that: it is a person's step, or this connection's role does not allow it.", next: "Leave it to a person, or open a new connection whose role allows it (briefing { role }); list_commands shows what an agent may dispatch." },
  NO_PROJECT: { meaning: "No project is open, and this needs one.", next: "Dispatch project.list, then project.enter (or project.create) to open one." },
  INTERNAL: { meaning: "Something broke inside the app; it is not the caller's mistake.", next: "Read get_terminal { level: \"error\" } for the cause, then retry once; tell a person if it fails again." },
  TIMEOUT: { meaning: "The app did not answer in time; the work may still be going on.", next: "Check get_runs and get_action_log before you retry, so nothing runs twice." },
  TOOL_ERROR: { meaning: "The tool failed with an error that has no code.", next: "Read the message, check get_terminal { level: \"error\" }, and retry with corrected params." },
  METHOD_NOT_FOUND: { meaning: "No agent tool has that name.", next: "Call tools/list for the 16 tools; commands go through the dispatch tool." },
  BAD_RESULT: { meaning: "The command ran but answered in a shape it did not promise.", next: "Read get_terminal { level: \"error\" } and tell a person; do not rely on that answer." },
};

export const FALLBACK_GUIDE: ErrorGuide = {
  meaning: "The command could not do what was asked; the message says why.",
  next: "Read the message and detail; get_terminal and get_action_log show more.",
};

/** The meaning and next step of a code (the fallback for a code the table does not know). */
export function guideFor(code: string): ErrorGuide {
  return Object.prototype.hasOwnProperty.call(ERROR_GUIDE, code) ? ERROR_GUIDE[code] : FALLBACK_GUIDE;
}

/**
 * Any error turned into the agent's one shape: the thrower's own `meaning` / `next` / `charged` win, the guide fills
 * the rest, and `charged` is "no" unless someone said otherwise (the bus says "unknown" for a paid command that failed
 * after its handler started).
 */
export function toAgentError(e: { code: string; message: string; detail?: string; meaning?: unknown; next?: unknown; charged?: unknown }, charged: Charged = "no"): AgentErrorBody {
  const guide = guideFor(e.code);
  const own = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : undefined);
  const ownCharged = e.charged === "no" || e.charged === "yes" || e.charged === "unknown" ? e.charged : undefined;
  return {
    code: e.code,
    message: e.message,
    ...(typeof e.detail === "string" ? { detail: e.detail } : {}),
    meaning: own(e.meaning) ?? guide.meaning,
    next: own(e.next) ?? guide.next,
    charged: ownCharged ?? charged,
  };
}
