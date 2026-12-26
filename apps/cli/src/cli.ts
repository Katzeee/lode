// Purpose: Executes one thin CLI invocation with structured stdout/stderr formatting and process exit codes.

import { LodeAppError } from "@lode/client";
import { boolFlag, parseCliArgs, stringFlag } from "./args.ts";
import { dispatchCommand } from "./commands.ts";
import { exitCodeForError, formatJsonError } from "./format.ts";
import { runMcpServer } from "./mcp.ts";
import { renderHelpText } from "./spec.ts";

export type CliIo = Readonly<{
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
  readStdin?: () => Promise<string>;
}>;

function formatHumanError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const lines = [`Error: ${message}`];
  if (error instanceof LodeAppError) {
    if (error.candidates !== undefined && error.candidates.length > 0) {
      lines.push("Candidates:");
      for (const candidate of error.candidates) {
        lines.push(`  - ${candidate.id}  ${candidate.name}`);
      }
    }
    if (error.hint !== undefined) {
      lines.push(`Hint: ${error.hint}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  let json = argv.includes("--json");
  try {
    const parsed = parseCliArgs(argv);
    json = boolFlag(parsed, "json");
    if (boolFlag(parsed, "help") || parsed.positionals.length === 0) {
      io.stdout(renderHelpText());
      return 0;
    }
    if (parsed.positionals[0] === "mcp") {
      await runMcpServer({
        profile: stringFlag(parsed, "profile"),
        workspace: stringFlag(parsed, "workspace"),
      });
      return 0;
    }
    const result = await dispatchCommand(parsed, io.readStdin);
    io.stdout(result.text);
    return 0;
  } catch (error) {
    if (json) {
      io.stdout(formatJsonError(error));
    } else {
      io.stderr(formatHumanError(error));
    }
    return exitCodeForError(error);
  }
}
