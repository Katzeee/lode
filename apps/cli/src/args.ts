// Purpose: Parses CLI command arguments, repeatable options, and key=value field flags without external dependencies.

import { LodeAppError } from "@lode/client";

export type ParsedCliArgs = Readonly<{
  positionals: readonly string[];
  flags: Readonly<Record<string, string | boolean | readonly string[]>>;
}>;

const VALUE_FLAGS = new Set([
  "profile",
  "workspace",
  "request-id",
  "depth",
  "limit",
  "cursor",
  "to",
  "from",
  "pos",
  "tag",
  "field",
  "add",
  "name",
  "idle-ms",
  "file",
]);

const REPEATABLE_FLAGS = new Set(["tag", "field"]);

const BOOLEAN_FLAGS = new Set(["json", "help", "todo", "open", "toggle", "create", "no-create"]);

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean | string[]> = {};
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
      continue;
    }
    if (!arg.startsWith("--") || arg === "--") {
      positionals.push(arg);
      continue;
    }
    const eqIndex = arg.indexOf("=");
    const rawName = eqIndex >= 0 ? arg.slice(2, eqIndex) : arg.slice(2);
    const inlineValue = eqIndex >= 0 ? arg.slice(eqIndex + 1) : undefined;

    if (BOOLEAN_FLAGS.has(rawName)) {
      if (inlineValue !== undefined) {
        throw new LodeAppError("INVALID_INPUT", `Flag --${rawName} does not take a value`);
      }
      flags[rawName] = true;
      continue;
    }
    if (VALUE_FLAGS.has(rawName)) {
      const value = inlineValue ?? argv[++i];
      if (value === undefined) {
        throw new LodeAppError("INVALID_INPUT", `Missing value for flag --${rawName}`);
      }
      if (REPEATABLE_FLAGS.has(rawName)) {
        const list = (flags[rawName] as string[] | undefined) ?? [];
        list.push(value);
        flags[rawName] = list;
      } else {
        flags[rawName] = value;
      }
      continue;
    }
    throw new LodeAppError("INVALID_INPUT", `Unknown flag: --${rawName}`);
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
