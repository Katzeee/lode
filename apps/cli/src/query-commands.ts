// Purpose: Parses structured LiveSearch clause flags and dispatches query run/eval/create/edit CLI subcommands.

import { LodeAppError, type QueryClauseInput, type ViewType } from "@lode/client";
import { requireArg, type CliOutput } from "./admin-commands.ts";
import { boolFlag, intFlag, listFlag, stringFlag, type ParsedCliArgs } from "./args.ts";
import { runMutation, type MutationContext } from "./commands.ts";
import { formatQueryEvalResult, formatQueryRunResult } from "./format.ts";

const VALID_VIEWS = new Set<string>(["outline", "table", "list", "cards"]);

export function parseViewFlag(args: ParsedCliArgs): ViewType | undefined {
  const raw = stringFlag(args, "view");
  if (raw === undefined) {
    return undefined;
  }
  if (!VALID_VIEWS.has(raw)) {
    throw new LodeAppError("INVALID_INPUT", `Invalid --view "${raw}". Expected outline, table, list, or cards.`);
  }
  return raw as ViewType;
}

function parseFieldPredicateFlag(raw: string): QueryClauseInput {
  const eq = raw.indexOf("=");
  if (eq > 0) {
    return {
      type: "field",
      field: raw.slice(0, eq),
      match: { kind: "text", value: raw.slice(eq + 1) },
    };
  }
  const colon = raw.lastIndexOf(":");
  if (colon > 0) {
    const field = raw.slice(0, colon);
    const pred = raw
      .slice(colon + 1)
      .trim()
      .toLowerCase();
    switch (pred) {
      case "set":
        return { type: "field", field, match: { kind: "set" } };
      case "unset":
      case "not-set":
        return { type: "field", field, match: { kind: "notSet" } };
      case "defined":
        return { type: "field", field, match: { kind: "defined" } };
      case "not-defined":
        return { type: "field", field, match: { kind: "notDefined" } };
      default:
        break;
    }
  }
  throw new LodeAppError(
    "INVALID_INPUT",
    `Invalid --field predicate "${raw}". Expected field=value, field:set, field:unset, field:defined, or field:not-defined.`,
  );
}

/** Parses standard CLI query flags (`--tag`, `--field`, `--done`, `--open`, `--todo`, `--text`, `--expr-json`). */
export function parseQueryClauses(args: ParsedCliArgs): QueryClauseInput[] {
  const clauses: QueryClauseInput[] = [];
  for (const tag of listFlag(args, "tag")) {
    clauses.push({ type: "supertag", tag });
  }
  for (const field of listFlag(args, "has-field")) {
    clauses.push({ type: "hasField", field });
  }
  for (const entry of listFlag(args, "field")) {
    clauses.push(parseFieldPredicateFlag(entry));
  }
  for (const parent of listFlag(args, "child-of")) {
    clauses.push({ type: "childOf", parent });
  }
  for (const owner of listFlag(args, "owned-by")) {
    clauses.push({ type: "ownedBy", owner });
  }
  for (const target of listFlag(args, "links-to")) {
    clauses.push({ type: "linksTo", target });
  }
  const wantDone = boolFlag(args, "done");
  const wantOpen = boolFlag(args, "open");
  if (wantDone && wantOpen) {
    throw new LodeAppError("INVALID_INPUT", "Flags --done and --open cannot be used together");
  }
  if (wantDone) {
    clauses.push({ type: "done", done: true });
  }
  if (wantOpen) {
    clauses.push({ type: "done", done: false });
  }
  if (boolFlag(args, "todo")) {
    clauses.push({ type: "todo" });
  }
  for (const text of listFlag(args, "text")) {
    clauses.push({ type: "text", text });
  }
  const rawJson = stringFlag(args, "expr-json");
  if (rawJson !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new LodeAppError("INVALID_INPUT", "Invalid JSON passed to --expr-json");
    }
    if (!Array.isArray(parsed)) {
      throw new LodeAppError("INVALID_INPUT", "--expr-json must be a JSON array of search clause objects");
    }
    clauses.push(...(parsed as QueryClauseInput[]));
  }
  return clauses;
}

export async function handleQueryCommand(ctx: MutationContext, args: ParsedCliArgs): Promise<CliOutput> {
  const sub = args.commandPath[1] ?? "";
  switch (sub) {
    case "run": {
      const target = requireArg(args.rest[0], "query run <search-node>");
      const { data } = await ctx.client.call(ctx.workspaceId, "query.run", {
        target,
        limit: intFlag(args, "limit"),
        cursor: stringFlag(args, "cursor"),
      });
      return ctx.emit(data, formatQueryRunResult(data));
    }
    case "eval": {
      const clauses = parseQueryClauses(args);
      const { data } = await ctx.client.call(ctx.workspaceId, "query.eval", {
        clauses,
        context: stringFlag(args, "context"),
        limit: intFlag(args, "limit"),
        cursor: stringFlag(args, "cursor"),
      });
      return ctx.emit(data, formatQueryEvalResult(data));
    }
    case "create": {
      const name = requireArg(args.rest[0], "query create <name> [clauses...]");
      const clauses = parseQueryClauses(args);
      return runMutation(
        ctx,
        "query.create",
        {
          name,
          to: stringFlag(args, "to"),
          clauses,
          viewType: parseViewFlag(args),
          position: intFlag(args, "pos"),
        },
        (data) => `${data.searchNode.name}: ${data.expression}  (${data.searchNode.id})\n`,
      );
    }
    case "edit": {
      const target = requireArg(args.rest[0], "query edit <search-node> [clauses...]");
      const clauses = parseQueryClauses(args);
      return runMutation(
        ctx,
        "query.edit",
        { target, clauses, append: boolFlag(args, "append") || undefined },
        (data) => `${data.searchNode.name}: ${data.expression}  (${data.searchNode.id})\n`,
      );
    }
    default:
      throw new LodeAppError("INVALID_INPUT", "Usage: lode query <run|eval|create|edit>", {
        hint: 'Run "lode query --help" to see subcommands.',
      });
  }
}
