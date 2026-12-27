// Purpose: Parses and validates CLI arguments strictly against the resolved command node in the hierarchical CLI spec.

import {
  LodeAppError,
  type FieldAutoInit,
  type FieldConfigPatchInput,
  type FieldDataType,
  type FieldHideRule,
  type FieldValueInput,
} from "@lode/client";
import { CLI_COMMANDS, GLOBAL_FLAGS, resolveCommandChain, type CliCommandSpec, type CliFlagSpec } from "./spec.ts";

export type ParsedCliArgs = Readonly<{
  commandPath: readonly string[];
  commandSpec: CliCommandSpec | undefined;
  positionals: readonly string[];
  rest: readonly string[];
  flags: Readonly<Record<string, string | boolean | readonly string[]>>;
}>;

const GLOBAL_FLAG_MAP = new Map(GLOBAL_FLAGS.map((flag) => [flag.name, flag]));

/** Extracts leading command-path tokens while skipping global flags so flags may appear anywhere. */
function detectCommandChain(argv: readonly string[]): readonly CliCommandSpec[] {
  const candidateTokens: string[] = [];
  let level: readonly CliCommandSpec[] | undefined = CLI_COMMANDS;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--") {
      break;
    }
    if (arg === "-h" || arg === "--help") {
      continue;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const rawName = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
      const globalSpec = GLOBAL_FLAG_MAP.get(rawName);
      if (eq < 0 && globalSpec !== undefined && globalSpec.kind !== "boolean") {
        i += 1;
      }
      continue;
    }
    if (level === undefined) {
      break;
    }
    const found: CliCommandSpec | undefined = level.find((cmd) => cmd.name === arg);
    if (found === undefined) {
      break;
    }
    candidateTokens.push(arg);
    level = found.subcommands;
  }
  return resolveCommandChain(CLI_COMMANDS, candidateTokens);
}

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  const helpRequested = argv.includes("--help") || argv.includes("-h");
  const chain = detectCommandChain(argv);
  const commandSpec = chain.at(-1);
  const commandPath = chain.map((cmd) => cmd.name);
  const allowedFlags = new Map<string, CliFlagSpec>([
    ...GLOBAL_FLAGS.map((f): [string, CliFlagSpec] => [f.name, f]),
    ...(commandSpec?.flags.map((f): [string, CliFlagSpec] => [f.name, f]) ?? []),
  ]);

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
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const eqIndex = arg.indexOf("=");
    const rawName = eqIndex >= 0 ? arg.slice(2, eqIndex) : arg.slice(2);
    const inlineValue = eqIndex >= 0 ? arg.slice(eqIndex + 1) : undefined;
    const spec = allowedFlags.get(rawName);
    if (spec === undefined) {
      if (helpRequested) {
        continue;
      }
      const cmdLabel = commandPath.length > 0 ? `lode ${commandPath.join(" ")}` : "lode";
      throw new LodeAppError("INVALID_INPUT", `Flag --${rawName} is not supported by "${cmdLabel}"`, {
        hint: commandSpec !== undefined ? `Usage: lode ${commandSpec.usage}` : 'Run "lode --help" for usage.',
      });
    }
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

  return {
    commandPath,
    commandSpec,
    positionals,
    rest: positionals.slice(commandPath.length),
    flags,
  };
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

/** Parses repeatable `--field k=v` entries, preserving multiple values for repeated keys. */
export function parseFieldAssignments(entries: readonly string[]): Record<string, FieldValueInput> {
  const buckets = new Map<string, string[]>();
  for (const entry of entries) {
    const eq = entry.indexOf("=");
    if (eq <= 0) {
      throw new LodeAppError("INVALID_INPUT", `Invalid --field "${entry}". Expected key=value.`);
    }
    const key = entry.slice(0, eq);
    const value = entry.slice(eq + 1);
    const list = buckets.get(key) ?? [];
    list.push(value);
    buckets.set(key, list);
  }
  const fields: Record<string, FieldValueInput> = {};
  for (const [key, values] of buckets) {
    fields[key] = values.length === 1 ? values[0]! : values;
  }
  return fields;
}

const VALID_DATA_TYPES = new Set<string>([
  "plain",
  "options",
  "instance",
  "checkbox",
  "date",
  "number",
  "integer",
  "url",
  "email",
]);
const VALID_HIDE_RULES = new Set<string>(["never", "when-empty", "when-not-empty", "when-default", "always"]);
const VALID_AUTO_INITS = new Set<string>(["none", "current-date", "ancestor-day-date"]);

function parseNullableNumber(raw: string, flagName: string): number | null {
  if (raw.trim().toLowerCase() === "none") {
    return null;
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new LodeAppError("INVALID_INPUT", `Flag --${flagName} must be a number or "none", got "${raw}"`);
  }
  return value;
}

/** Extracts a FieldConfigPatchInput from standard field configuration CLI flags, or undefined if none were set. */
export function parseFieldConfigFlags(args: ParsedCliArgs): FieldConfigPatchInput | undefined {
  const single = boolFlag(args, "single");
  const list = boolFlag(args, "list");
  if (single && list) {
    throw new LodeAppError("INVALID_INPUT", "Flags --single and --list cannot be used together");
  }
  const required = boolFlag(args, "required");
  const noRequired = boolFlag(args, "no-required");
  if (required && noRequired) {
    throw new LodeAppError("INVALID_INPUT", "Flags --required and --no-required cannot be used together");
  }
  const autocollect = boolFlag(args, "autocollect");
  const noAutocollect = boolFlag(args, "no-autocollect");
  if (autocollect && noAutocollect) {
    throw new LodeAppError("INVALID_INPUT", "Flags --autocollect and --no-autocollect cannot be used together");
  }

  const rawType = stringFlag(args, "type");
  if (rawType !== undefined && !VALID_DATA_TYPES.has(rawType)) {
    throw new LodeAppError(
      "INVALID_INPUT",
      `Invalid --type "${rawType}". Expected one of: ${[...VALID_DATA_TYPES].join(", ")}.`,
    );
  }
  const rawHide = stringFlag(args, "hide");
  if (rawHide !== undefined && !VALID_HIDE_RULES.has(rawHide)) {
    throw new LodeAppError(
      "INVALID_INPUT",
      `Invalid --hide "${rawHide}". Expected one of: ${[...VALID_HIDE_RULES].join(", ")}.`,
    );
  }
  const rawAutoInit = stringFlag(args, "auto-init");
  if (rawAutoInit !== undefined && !VALID_AUTO_INITS.has(rawAutoInit)) {
    throw new LodeAppError(
      "INVALID_INPUT",
      `Invalid --auto-init "${rawAutoInit}". Expected one of: ${[...VALID_AUTO_INITS].join(", ")}.`,
    );
  }
  const rawSource = stringFlag(args, "source");
  const rawMin = stringFlag(args, "min");
  const rawMax = stringFlag(args, "max");

  const patch: FieldConfigPatchInput = {
    ...(rawType !== undefined ? { dataType: rawType as FieldDataType } : {}),
    ...(single ? { cardinality: "single" } : list ? { cardinality: "list" } : {}),
    ...(required ? { required: true } : noRequired ? { required: false } : {}),
    ...(rawHide !== undefined ? { hideField: rawHide as FieldHideRule } : {}),
    ...(autocollect ? { autocollect: true } : noAutocollect ? { autocollect: false } : {}),
    ...(rawSource !== undefined
      ? { sourceSupertag: rawSource.trim().toLowerCase() === "none" ? null : rawSource }
      : {}),
    ...(rawMin !== undefined ? { minValue: parseNullableNumber(rawMin, "min") } : {}),
    ...(rawMax !== undefined ? { maxValue: parseNullableNumber(rawMax, "max") } : {}),
    ...(rawAutoInit !== undefined ? { autoInit: rawAutoInit as FieldAutoInit } : {}),
  };
  return Object.keys(patch).length === 0 ? undefined : patch;
}
