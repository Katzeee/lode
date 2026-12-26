// Purpose: Parses and validates CLI command arguments strictly against the declarative per-command CLI specification.

import { LodeAppError } from "@lode/client";
import { ALL_CLI_FLAGS, CLI_COMMAND_BY_NAME, GLOBAL_FLAGS } from "./spec.ts";

export type ParsedCliArgs = Readonly<{
  positionals: readonly string[];
  flags: Readonly<Record<string, string | boolean | readonly string[]>>;
}>;

const GLOBAL_FLAG_NAMES = new Set(GLOBAL_FLAGS.map((flag) => flag.name));

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean | string[]> = {};
  const seenFlags: string[] = [];
  let literalOnly = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (literalOnly) {
      positionals.push(arg);
      continue;
    }
    if (arg === "--") {
      literalOnly = true;
      continue;
    }
    if (arg === "-h") {
      flags.help = true;
      seenFlags.push("help");
      continue;
    }
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const eqIndex = arg.indexOf("=");
    const rawName = eqIndex >= 0 ? arg.slice(2, eqIndex) : arg.slice(2);
    const inlineValue = eqIndex >= 0 ? arg.slice(eqIndex + 1) : undefined;
    const spec = ALL_CLI_FLAGS.get(rawName);
    if (spec === undefined) {
      throw new LodeAppError("INVALID_INPUT", `Unknown flag: --${rawName}`, {
        hint: 'Run "lode --help" to inspect supported flags.',
      });
    }
    seenFlags.push(rawName);
    if (spec.kind === "boolean") {
      if (inlineValue !== undefined) {
        throw new LodeAppError("INVALID_INPUT", `Flag --${rawName} does not take a value`);
      }
      flags[rawName] = true;
      continue;
    }
    const value = inlineValue ?? argv[++i];
    if (value === undefined) {
      throw new LodeAppError("INVALID_INPUT", `Missing value for flag --${rawName}`);
    }
    if (spec.kind === "repeatable") {
      const list = (flags[rawName] as string[] | undefined) ?? [];
      list.push(value);
      flags[rawName] = list;
    } else {
      flags[rawName] = value;
    }
  }

  const commandName = positionals[0];
  if (commandName !== undefined && flags.help !== true) {
    const commandSpec = CLI_COMMAND_BY_NAME.get(commandName);
    if (commandSpec !== undefined) {
      const allowed = new Set([...GLOBAL_FLAG_NAMES, ...commandSpec.flags.map((flag) => flag.name)]);
      for (const flagName of seenFlags) {
        if (!allowed.has(flagName)) {
          throw new LodeAppError("INVALID_INPUT", `Flag --${flagName} is not supported by "lode ${commandName}"`, {
            hint: `Usage: lode ${commandSpec.usage}`,
          });
        }
      }
    }
  }

  return { positionals, flags };
}

export function stringFlag(args: ParsedCliArgs, name: string): string | undefined {
  const value = args.flags[name];
  return typeof value === "string" ? value : undefined;
}

export function boolFlag(args: ParsedCliArgs, name: string): boolean {
  return args.flags[name] === true;
}

export function listFlag(args: ParsedCliArgs, name: string): string[] {
  const value = args.flags[name];
  return Array.isArray(value) ? [...(value as readonly string[])] : [];
}

export function intFlag(args: ParsedCliArgs, name: string): number | undefined {
  const raw = stringFlag(args, name);
  if (raw === undefined) {
    return undefined;
  }
  if (!/^-?\d+$/u.test(raw)) {
    throw new LodeAppError("INVALID_INPUT", `Flag --${name} must be an integer, got "${raw}"`);
  }
  return Number(raw);
}

export function parseFieldFlags(entries: readonly string[]): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const entry of entries) {
    const eq = entry.indexOf("=");
    if (eq <= 0) {
      throw new LodeAppError("INVALID_INPUT", `Invalid --field "${entry}". Expected key=value.`);
    }
    fields[entry.slice(0, eq)] = entry.slice(eq + 1);
  }
  return fields;
}
