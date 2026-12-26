// Purpose: Defines commit origins that separate undoable commands from persistent system and automation writes.

/**
 * Commit origins. The undo manager skips every origin under `EXCLUDED` and `AUTOMATION`: allocation,
 * so undoing a command never removes a node's creation facts; the seeding of a copy's name text from
 * its base, so undoing the first edit returns the name to its base; history writes such as the Trash
 * occurrences an Undo ensures, so Redo keeps them; and automation writes (CLI/MCP/Agent), which are
 * excluded from the device-level interactive Undo stack.
 */
export const EXCLUDED = "sys:";
export const AUTOMATION = "auto:";

export const GENESIS = `${EXCLUDED}genesis`;
export const ALLOCATION = `${EXCLUDED}allocation`;
export const NAME_SEED = `${EXCLUDED}name-seed`;
export const HISTORY = `${EXCLUDED}history`;

/** A command's own interactive writes: one undo step. */
export const COMMAND = "command";
/** A non-interactive automation command's writes: excluded from device Undo. */
export const AUTOMATION_COMMAND = `${AUTOMATION}command`;
/** Rollback of a failed automation command: excluded from device Undo. */
export const AUTOMATION_ROLLBACK = `${AUTOMATION}rollback`;

export type CommandOrigin = "user" | "automation";

export function commitOriginOf(origin: CommandOrigin): string {
  return origin === "automation" ? AUTOMATION_COMMAND : COMMAND;
}
