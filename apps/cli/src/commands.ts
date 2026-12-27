// Purpose: Dispatches parsed CLI outline, search, journal, schema, query, dry-run, and export/import commands over @lode/client.

import { readFileSync } from "node:fs";
import {
  LodeAppError,
  LodeClient,
  type AppMethod,
  type AppMethodMap,
  type ImportNode,
  type MountedWorkspace,
} from "@lode/client";
import {
  handleDaemonCommand,
  handleDoctorCommand,
  handleWorkspaceCommand,
  requireArg,
  type CliEmitter,
  type CliOutput,
} from "./admin-commands.ts";
import { boolFlag, intFlag, listFlag, parseFieldAssignments, stringFlag, type ParsedCliArgs } from "./args.ts";
import { renderCompletion } from "./completion.ts";
import { handleEditCommand, parseDoneFlags } from "./edit-command.ts";
import { handleFieldCommand } from "./field-commands.ts";
import { formatJsonOk, formatNodeLine, formatSearchResult, formatShowResult } from "./format.ts";
import { handleQueryCommand } from "./query-commands.ts";
import { handleTagCommand } from "./tag-commands.ts";

export type { CliOutput } from "./admin-commands.ts";

export type MutationContext = Readonly<{
  client: LodeClient;
  workspaceId: MountedWorkspace["id"];
  requestId?: string;
  dryRun: boolean;
  emit: CliEmitter;
}>;

export async function runMutation<M extends AppMethod>(
  ctx: MutationContext,
  method: M,
  params: AppMethodMap[M]["params"],
  formatResult: (data: AppMethodMap[M]["result"]) => string,
): Promise<CliOutput> {
  if (ctx.dryRun) {
    const { data } = await ctx.client.dryRun(ctx.workspaceId, method, params);
    return ctx.emit(data, `[dry-run] ${data.summary}\n`);
  }
  const { data } = await ctx.client.call(
    ctx.workspaceId,
    method,
    params,
    ctx.requestId !== undefined ? { requestId: ctx.requestId } : {},
  );
  return ctx.emit(data, formatResult(data));
}

export async function dispatchCommand(args: ParsedCliArgs, readStdin?: () => Promise<string>): Promise<CliOutput> {
  const command = args.commandPath[0] ?? args.positionals[0];
  const json = boolFlag(args, "json");
  const profile = stringFlag(args, "profile");
  const workspaceFlag = stringFlag(args, "workspace");
  const requestId = stringFlag(args, "request-id");
  const dryRun = boolFlag(args, "dry-run");
  const emit: CliEmitter = (data, human) => ({ text: json ? formatJsonOk(data) : human });

  if (command === "completion") {
    const shell = requireArg(args.rest[0], "completion <bash|zsh|fish|powershell>");
    return { text: renderCompletion(shell) };
  }
  if (command === "daemon") {
    return handleDaemonCommand(args.commandPath[1] ?? args.rest[0], args, profile, emit);
  }
  if (command === "doctor") {
    return handleDoctorCommand(profile, workspaceFlag, emit);
  }

  const client = await LodeClient.connect({ profile });
  try {
    if (command === "workspace") {
      const sub = args.commandPath[1];
      return await handleWorkspaceCommand(client, sub !== undefined ? [sub, ...args.rest] : args.rest, args, emit);
    }
    const workspace = await client.resolveWorkspace(workspaceFlag);
    const ctx: MutationContext = { client, workspaceId: workspace.id, requestId, dryRun, emit };
    return await handleAppCommand(ctx, command!, args, readStdin);
  } finally {
    client.close();
  }
}

async function handleAppCommand(
  ctx: MutationContext,
  command: string,
  args: ParsedCliArgs,
  readStdin?: () => Promise<string>,
): Promise<CliOutput> {
  const { client, workspaceId, emit } = ctx;
  const { rest } = args;
  switch (command) {
    case "show": {
      const target = rest[0] ?? "home";
      const { data } = await client.call(workspaceId, "show", {
        target,
        depth: intFlag(args, "depth"),
        limit: intFlag(args, "limit"),
        cursor: stringFlag(args, "cursor"),
      });
      return emit(data, formatShowResult(data));
    }
    case "search": {
      const query = requireArg(rest.join(" ").trim() || undefined, "search <query>");
      const tags = listFlag(args, "tag");
      const { data } = await client.call(workspaceId, "search", {
        query,
        ...(tags.length > 0 ? { tags } : {}),
        limit: intFlag(args, "limit"),
        cursor: stringFlag(args, "cursor"),
      });
      return emit(data, formatSearchResult(data));
    }
    case "journal": {
      const date = rest[0];
      const depth = intFlag(args, "depth");
      const addText = stringFlag(args, "add");
      const createDay = boolFlag(args, "create");
      if (addText !== undefined || createDay) {
        return runMutation(ctx, "journal.add", { date, text: addText, depth }, (data) =>
          data.added !== undefined
            ? `${formatNodeLine(data.added)}\n`
            : data.node === undefined
              ? `No journal entry for ${data.date}.\n`
              : formatShowResult({ node: data.node, children: data.children, totalChildren: data.children.length }),
        );
      }
      if (ctx.dryRun) {
        const { data } = await client.dryRun(workspaceId, "journal.read", { date, depth });
        return emit(data, `[dry-run] ${data.summary}\n`);
      }
      const { data } = await client.call(workspaceId, "journal.read", { date, depth });
      return emit(
        data,
        !data.exists || data.node === undefined
          ? `No journal entry for ${data.date}.\n`
          : formatShowResult({ node: data.node, children: data.children, totalChildren: data.children.length }),
      );
    }
    case "add": {
      const text = rest[0];
      if (text === undefined) {
        throw new LodeAppError("INVALID_INPUT", "Usage: lode add <text>");
      }
      const fieldList = listFlag(args, "field");
      return runMutation(
        ctx,
        "add",
        {
          text,
          to: stringFlag(args, "to"),
          tags: listFlag(args, "tag"),
          fields: fieldList.length > 0 ? parseFieldAssignments(fieldList) : undefined,
          todo: boolFlag(args, "todo") || undefined,
          position: intFlag(args, "pos"),
          createTag: boolFlag(args, "create-tag") || undefined,
          createField: boolFlag(args, "create-field") || undefined,
        },
        (data) => `${formatNodeLine(data.node)}\n`,
      );
    }
    case "edit":
      return handleEditCommand(ctx, args);
    case "done": {
      const target = requireArg(rest[0], "done <node> [--open|--toggle]");
      const state = parseDoneFlags(args, false) ?? "done";
      return runMutation(ctx, "done", { target, state }, (data) => `${formatNodeLine(data.node)}\n`);
    }
    case "mv": {
      const target = requireArg(rest[0], "mv <node> <to>");
      const to = requireArg(rest[1], "mv <node> <to>");
      return runMutation(
        ctx,
        "move",
        { target, to, from: stringFlag(args, "from"), position: intFlag(args, "pos") },
        (data) => `Moved ${data.node.id} -> ${data.to}\n`,
      );
    }
    case "rm": {
      const target = requireArg(rest[0], "rm <node> [--from <parent>]");
      return runMutation(ctx, "remove", { target, from: stringFlag(args, "from") }, (data) =>
        data.trashed ? `Trashed ${data.removed}\n` : `Removed reference ${data.removed}\n`,
      );
    }
    case "tag":
      return handleTagCommand(ctx, args);
    case "field":
      return handleFieldCommand(ctx, args);
    case "query":
      return handleQueryCommand(ctx, args);
    case "export": {
      const { data } = await client.call(workspaceId, "export", { target: rest[0], depth: intFlag(args, "depth") });
      return emit(data, `${JSON.stringify(data, null, 2)}\n`);
    }
    case "import": {
      const file = stringFlag(args, "file");
      const raw = file !== undefined ? readFileSync(file, "utf8") : await (readStdin?.() ?? Promise.resolve(""));
      if (raw.trim() === "") {
        throw new LodeAppError("INVALID_INPUT", "Import requires JSON input via --file <path> or stdin");
      }
      const parsed = JSON.parse(raw) as ImportNode[] | { nodes?: ImportNode[]; root?: { children?: ImportNode[] } };
      const nodes = Array.isArray(parsed) ? parsed : (parsed.nodes ?? parsed.root?.children ?? []);
      return runMutation(
        ctx,
        "import",
        {
          to: stringFlag(args, "to"),
          nodes,
          ...(boolFlag(args, "create-tag") ? { createTag: true } : {}),
          ...(boolFlag(args, "create-field") ? { createField: true } : {}),
        },
        (data) => `Imported ${data.created.length} node(s) into ${data.parent}\n`,
      );
    }
    default:
      throw new LodeAppError("INVALID_INPUT", `Unknown command "${command}". Run "lode --help" for usage.`);
  }
}
