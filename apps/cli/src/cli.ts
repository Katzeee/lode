// Purpose: Executes one thin CLI invocation with multi-level help, structured stdout/stderr formatting, and exit codes.

import { DAEMON_BUILD, LodeAppError, protocolVersion } from "@lode/client";
import cliPackage from "../package.json" with { type: "json" };
import { boolFlag, parseCliArgs, stringFlag } from "./args.ts";
import { dispatchCommand } from "./commands.ts";
import { exitCodeForError, formatJsonError, formatJsonOk } from "./format.ts";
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
    if (parsed.positionals[0] === "help") {
      io.stdout(renderHelpText(parsed.positionals.slice(1)));
      return 0;
    }
    if (boolFlag(parsed, "version")) {
      const info = { version: cliPackage.version, daemonBuild: DAEMON_BUILD, protocol: protocolVersion };
      io.stdout(json ? formatJsonOk(info) : `lode ${info.version} (${info.daemonBuild})\n`);
      return 0;
    }
    if (boolFlag(parsed, "help") || parsed.positionals.length === 0) {
      io.stdout(renderHelpText(parsed.commandPath));
      return 0;
    }
    if (parsed.commandPath[0] === "mcp") {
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
