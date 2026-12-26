// Purpose: Dispatches parsed CLI outline, search, tag, field, dry-run, and export/import commands over @lode/client.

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
import { boolFlag, intFlag, listFlag, parseFieldFlags, stringFlag, type ParsedCliArgs } from "./args.ts";
import { renderCompletion } from "./completion.ts";
import {
  formatFieldList,
  formatJsonOk,
  formatNodeLine,
  formatQueryResult,
  formatSearchResult,
  formatShowResult,
  formatTagList,
} from "./format.ts";

export type { CliOutput } from "./admin-commands.ts";

type MutationContext = Readonly<{
  client: LodeClient;
  workspaceId: MountedWorkspace["id"];
  requestId?: string;
  dryRun: boolean;
  emit: CliEmitter;
}>;

async function runMutation<M extends AppMethod>(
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
  const [command, ...rest] = args.positionals;
  const json = boolFlag(args, "json");
  const profile = stringFlag(args, "profile");
  const workspaceFlag = stringFlag(args, "workspace");
  const requestId = stringFlag(args, "request-id");
  const dryRun = boolFlag(args, "dry-run");
  const emit: CliEmitter = (data, human) => ({ text: json ? formatJsonOk(data) : human });

  if (command === "completion") {
    const shell = requireArg(rest[0], "completion <bash|zsh|fish|powershell>");
    return { text: renderCompletion(shell) };
  }
  if (command === "daemon") {
    return handleDaemonCommand(rest[0], args, profile, emit);
  }
  if (command === "doctor") {
    return handleDoctorCommand(profile, workspaceFlag, emit);
  }

  const client = await LodeClient.connect({ profile });
  try {
    if (command === "workspace") {
      return await handleWorkspaceCommand(client, rest, args, emit);
    }
    const workspace = await client.resolveWorkspace(workspaceFlag);
    const ctx: MutationContext = { client, workspaceId: workspace.id, requestId, dryRun, emit };
    return await handleAppCommand(ctx, command!, rest, args, readStdin);
  } finally {
    client.close();
  }
}

async function handleAppCommand(
  ctx: MutationContext,
  command: string,
  rest: readonly string[],
  args: ParsedCliArgs,
  readStdin?: () => Promise<string>,
): Promise<CliOutput> {
  const { client, workspaceId, emit } = ctx;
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
      const { data } = await client.call(workspaceId, "search", {
        query,
        tag: listFlag(args, "tag")[0],
        limit: intFlag(args, "limit"),
        cursor: stringFlag(args, "cursor"),
      });
      return emit(data, formatSearchResult(data));
    }
    case "query": {
      const target = requireArg(rest[0], "query <search-node>");
      const { data } = await client.call(workspaceId, "query", {
        target,
        limit: intFlag(args, "limit"),
        cursor: stringFlag(args, "cursor"),
      });
      return emit(data, formatQueryResult(data));
    }
    case "tag":
      return handleTagCommand(ctx, rest, args);
    case "field":
      return handleFieldCommand(ctx, rest);
    case "add": {
      const text = requireArg(rest[0], "add <text>");
      const fieldList = listFlag(args, "field");
      return runMutation(
        ctx,
        "add",
        {
          text,
          to: stringFlag(args, "to"),
          tags: listFlag(args, "tag"),
          fields: fieldList.length > 0 ? parseFieldFlags(fieldList) : undefined,
          todo: boolFlag(args, "todo") || undefined,
          position: intFlag(args, "pos"),
        },
        (data) => `${formatNodeLine(data.node)}\n`,
      );
    }
    case "journal":
      return runMutation(
        ctx,
        "journal",
        {
          date: rest[0],
          add: stringFlag(args, "add"),
          depth: intFlag(args, "depth"),
          create: boolFlag(args, "create") || undefined,
        },
        (data) => {
          if (data.added !== undefined) {
            return `${formatNodeLine(data.added)}\n`;
          }
          return !data.exists || data.node === undefined
            ? `No journal entry for ${data.date}.\n`
            : formatShowResult({ node: data.node, children: data.children, totalChildren: data.children.length });
        },
      );
    case "edit": {
      const target = requireArg(rest[0], "edit <node> <text>");
      const text = requireArg(rest.slice(1).join(" "), "edit <node> <text>");
      return runMutation(ctx, "edit", { target, text }, (data) => `${formatNodeLine(data.node)}\n`);
    }
    case "done": {
      const target = requireArg(rest[0], "done <node> [--open|--toggle]");
      const state = boolFlag(args, "open") ? "open" : boolFlag(args, "toggle") ? "toggle" : "done";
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
    case "export": {
      const { data } = await client.call(workspaceId, "export", { target: rest[0], depth: intFlag(args, "depth") });
      return { text: `${JSON.stringify(data, null, 2)}\n` };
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
        { to: stringFlag(args, "to"), nodes },
        (data) => `Imported ${data.created.length} node(s) into ${data.parent}\n`,
      );
    }
    default:
      throw new LodeAppError("INVALID_INPUT", `Unknown command "${command}". Run "lode --help" for usage.`);
  }
}

async function handleTagCommand(
  ctx: MutationContext,
  rest: readonly string[],
  args: ParsedCliArgs,
): Promise<CliOutput> {
  const [sub, target, tag] = rest;
  switch (sub ?? "") {
    case "list": {
      const { data } = await ctx.client.call(ctx.workspaceId, "tag.list", {});
      return ctx.emit(data, formatTagList(data));
    }
    case "add": {
      const nodeId = requireArg(target, "tag add <node> <tag>");
      const tagSpec = requireArg(tag, "tag add <node> <tag>");
      return runMutation(
        ctx,
        "tag.add",
        { target: nodeId, tag: tagSpec, create: !boolFlag(args, "no-create") },
        (data) => `${formatNodeLine(data.node)}\n`,
      );
    }
    case "rm": {
      const nodeId = requireArg(target, "tag rm <node> <tag>");
      const tagSpec = requireArg(tag, "tag rm <node> <tag>");
      return runMutation(
        ctx,
        "tag.remove",
        { target: nodeId, tag: tagSpec },
        (data) => `${formatNodeLine(data.node)}\n`,
      );
    }
    default:
      throw new LodeAppError("INVALID_INPUT", "Usage: lode tag <list|add|rm>");
  }
}

async function handleFieldCommand(ctx: MutationContext, rest: readonly string[]): Promise<CliOutput> {
  const [sub, target, field, ...valueParts] = rest;
  switch (sub ?? "") {
    case "list": {
      const { data } = await ctx.client.call(ctx.workspaceId, "field.list", {});
      return ctx.emit(data, formatFieldList(data));
    }
    case "set": {
      const nodeId = requireArg(target, "field set <node> <field> <value>");
      const fieldSpec = requireArg(field, "field set <node> <field> <value>");
      const value = valueParts.join(" ");
      return runMutation(
        ctx,
        "field.set",
        { target: nodeId, field: fieldSpec, value },
        (data) => `${data.field.fieldName}: ${data.field.values.join(", ") || "(empty)"}\n`,
      );
    }
    default:
      throw new LodeAppError("INVALID_INPUT", "Usage: lode field <list|set>");
  }
}
