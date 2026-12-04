// Purpose: Lets editor commands compose within one history step without exposing its writer or document.

import type { Command as ModelCommand } from "../commands/run.ts";
import type { Writer } from "../operations/writer.ts";

const scopeBrand = Symbol("command scope");

export type CommandScope = { readonly [scopeBrand]: true };
export type Command<Args extends readonly unknown[], Result> = (scope: CommandScope, ...args: Args) => Result;

const activeWriters = new WeakMap<CommandScope, Writer>();

export function withCommandScope<Result>(writer: Writer, body: (scope: CommandScope) => Result): Result {
  const scope: CommandScope = Object.freeze({ [scopeBrand]: true });
  activeWriters.set(scope, writer);
  try {
    return body(scope);
  } finally {
    activeWriters.delete(scope);
  }
}

/** Adapts a trusted model command for the package's editor interface. */
export function editorCommand<Args extends readonly unknown[], Result>(
  command: ModelCommand<Args, Result>,
): Command<Args, Result> {
  return (scope, ...args) => {
    const writer = activeWriters.get(scope);
    if (writer === undefined) {
      throw new Error("the editor command scope has expired or is invalid");
    }
    return command(writer, ...args);
  };
}
