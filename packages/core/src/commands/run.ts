// Purpose: Runs a command as one undo step of the command history, the one way a command reaches the document.

import type { History } from "../history/history.ts";
import type { Writer } from "../operations/writer.ts";

/**
 * A command: reads and writes through the writer of one history step and returns what its caller
 * needs, such as a created node's id. A command whose result would be unchanged returns before any
 * write, so the history records no step for it. Each command group lives in its own module; adding a
 * command is a new function there, run through `runCommand`.
 */
export type Command<Args extends readonly unknown[], Result> = (writer: Writer, ...args: Args) => Result;

/** Runs `command` as one command of `history`: one undo step, or none when it wrote nothing. */
export function runCommand<Args extends readonly unknown[], Result>(
  history: History,
  command: Command<Args, Result>,
  ...args: Args
): Result {
  return history.command((writer) => command(writer, ...args));
}
