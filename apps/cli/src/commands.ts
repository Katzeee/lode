// Purpose: Dispatches parsed CLI commands via one path-keyed handler map backed by the hierarchical CLI command spec.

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
import { FIELD_HANDLERS } from "./field-commands.ts";
import { formatJsonOk, formatNodeLine, formatSearchResult, formatShowResult } from "./format.ts";
import { QUERY_HANDLERS } from "./query-commands.ts";
import { SETTINGS_HANDLERS } from "./settings-commands.ts";
import { TAG_HANDLERS } from "./tag-commands.ts";

export type { CliOutput } from "./admin-commands.ts";

export type MutationContext = Readonly<{
  client: LodeClient;
  workspaceId: MountedWorkspace["id"];
  requestId?: string;
  dryRun: boolean;
  emit: CliEmitter;
  readStdin?: () => Promise<string>;
}>;

export type LeafHandler = (ctx: MutationContext, args: ParsedCliArgs) => Promise<CliOutput>;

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

const OUTLINE_HANDLERS: Readonly<Record<string, LeafHandler>> = {
  show: async (ctx, args) => {
    const { data } = await ctx.client.call(ctx.workspaceId, "show", {
      target: args.rest[0] ?? "home",
      depth: intFlag(args, "depth"),
      limit: intFlag(args, "limit"),
      cursor: stringFlag(args, "cursor"),
    });
    return ctx.emit(data, formatShowResult(data));
  },
  search: async (ctx, args) => {
    const query = requireArg(args.rest.join(" ").trim() || undefined, args.commandSpec!.usage);
    const tags = listFlag(args, "tag");
    const { data } = await ctx.client.call(ctx.workspaceId, "search", {
      query,
      ...(tags.length > 0 ? { tags } : {}),
      limit: intFlag(args, "limit"),
      cursor: stringFlag(args, "cursor"),
    });
    return ctx.emit(data, formatSearchResult(data));
  },
  journal: async (ctx, args) => {
    const date = args.rest[0];
    const depth = intFlag(args, "depth");
    const addText = stringFlag(args, "add");
    if (addText !== undefined || boolFlag(args, "create")) {
      return runMutation(ctx, "journal.add", { date, text: addText, depth }, (data) =>
        data.added !== undefined
          ? `${formatNodeLine(data.added)}\n`
          : data.node === undefined
            ? `No journal entry for ${data.date}.\n`
            : formatShowResult({ node: data.node, children: data.children, totalChildren: data.children.length }),
      );
    }
    if (ctx.dryRun) {
      const { data } = await ctx.client.dryRun(ctx.workspaceId, "journal.read", { date, depth });
      return ctx.emit(data, `[dry-run] ${data.summary}\n`);
    }
    const { data } = await ctx.client.call(ctx.workspaceId, "journal.read", { date, depth });
    return ctx.emit(
      data,
      !data.exists || data.node === undefined
        ? `No journal entry for ${data.date}.\n`
        : formatShowResult({ node: data.node, children: data.children, totalChildren: data.children.length }),
    );
  },
  add: (ctx, args) => {
    const text = args.rest[0];
    if (text === undefined) {
      throw new LodeAppError("INVALID_INPUT", `Usage: lode ${args.commandSpec!.usage}`);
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
  },
  edit: (ctx, args) => handleEditCommand(ctx, args),
  done: (ctx, args) => {
    const target = requireArg(args.rest[0], args.commandSpec!.usage);
    const state = parseDoneFlags(args, false) ?? "done";
    return runMutation(ctx, "done", { target, state }, (data) => `${formatNodeLine(data.node)}\n`);
  },
  mv: (ctx, args) => {
    const target = requireArg(args.rest[0], args.commandSpec!.usage);
    const to = requireArg(args.rest[1], args.commandSpec!.usage);
    const leaveReference = boolFlag(args, "leave-ref") || undefined;
    return runMutation(
      ctx,
      "move",
      { target, to, from: stringFlag(args, "from"), position: intFlag(args, "pos"), leaveReference },
      (data) =>
        data.leftReference
          ? `Moved ${data.node.id} -> ${data.to} (left reference in ${data.from})\n`
          : `Moved ${data.node.id} -> ${data.to}\n`,
    );
  },
  rm: (ctx, args) => {
    const target = requireArg(args.rest[0], args.commandSpec!.usage);
    return runMutation(ctx, "remove", { target, from: stringFlag(args, "from") }, (data) =>
      data.trashed ? `Trashed ${data.removed}\n` : `Removed reference ${data.removed}\n`,
    );
  },
  export: async (ctx, args) => {
    const { data } = await ctx.client.call(ctx.workspaceId, "export", {
      target: args.rest[0],
      depth: intFlag(args, "depth"),
    });
    return ctx.emit(data, `${JSON.stringify(data, null, 2)}\n`);
  },
  import: async (ctx, args) => {
    const file = stringFlag(args, "file");
    const raw = file !== undefined ? readFileSync(file, "utf8") : await (ctx.readStdin?.() ?? Promise.resolve(""));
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
  },
};

const APP_LEAF_HANDLERS: Readonly<Record<string, LeafHandler>> = {
  ...OUTLINE_HANDLERS,
  ...SETTINGS_HANDLERS,
  ...TAG_HANDLERS,
  ...FIELD_HANDLERS,
  ...QUERY_HANDLERS,
};

export async function dispatchCommand(args: ParsedCliArgs, readStdin?: () => Promise<string>): Promise<CliOutput> {
  if (args.commandSpec === undefined) {
    throw new LodeAppError(
      "INVALID_INPUT",
      `Unknown command "${args.positionals[0] ?? ""}". Run "lode --help" for usage.`,
    );
  }
  if (args.commandSpec.subcommands !== undefined && args.commandSpec.subcommands.length > 0) {
    const cmdLabel = args.commandPath.join(" ");
    throw new LodeAppError("INVALID_INPUT", `Usage: lode ${args.commandSpec.usage}`, {
      hint: `Run "lode ${cmdLabel} --help" to see subcommands.`,
    });
  }

  const command = args.commandPath[0]!;
  const json = boolFlag(args, "json");
  const profile = stringFlag(args, "profile");
  const workspaceFlag = stringFlag(args, "workspace");
  const requestId = stringFlag(args, "request-id");
  const dryRun = boolFlag(args, "dry-run");
  const emit: CliEmitter = (data, human) => ({ text: json ? formatJsonOk(data) : human });

  if (command === "completion") {
    const shell = requireArg(args.rest[0], args.commandSpec.usage);
    return { text: renderCompletion(shell) };
  }
  if (command === "daemon") {
    return handleDaemonCommand(args.commandPath[1], args, profile, emit);
  }
  if (command === "doctor") {
    return handleDoctorCommand(profile, workspaceFlag, emit);
  }

  const client = await LodeClient.connect({ profile });
  try {
    if (command === "workspace") {
      return await handleWorkspaceCommand(client, [args.commandPath[1]!, ...args.rest], args, emit);
    }
    const workspace = await client.resolveWorkspace(workspaceFlag);
    const ctx: MutationContext = { client, workspaceId: workspace.id, requestId, dryRun, emit, readStdin };
    const handler = APP_LEAF_HANDLERS[args.commandPath.join(".")];
    if (handler === undefined) {
      throw new LodeAppError("INVALID_INPUT", `Unknown command "${args.commandPath.join(" ")}".`);
    }
    return await handler(ctx, args);
  } finally {
    client.close();
  }
}
