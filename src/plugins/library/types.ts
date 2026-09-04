/**
 * The Library data model lives in the kernel protocol since FP1-6
 * (`src/kernel/protocol/libraryTypes.ts`): Documents builds B-Roll canvases
 * from library items and the Inspector mirrors names into the Library, and
 * core may not import this plugin — so the TYPES are protocol, the CODE is
 * here. This file re-exports them for the plugin's own modules.
 */
export * from "../../kernel/protocol/libraryTypes";
