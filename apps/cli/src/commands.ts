// Purpose: Dispatches parsed CLI outline, search, tag, field, and export/import commands over @lode/client.

import { readFileSync } from "node:fs";
import { LodeAppError, LodeClient, type ImportNode, type MountedWorkspace } from "@lode/client";
import {
  handleDaemonCommand,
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

export async function dispatchCommand(args: ParsedCliArgs, readStdin?: () => Promise<string>): Promise<CliOutput> {
  const [command, ...rest] = args.positionals;
  const json = boolFlag(args, "json");
  const profile = stringFlag(args, "profile");
  const workspaceFlag = stringFlag(args, "workspace");
  const requestId = stringFlag(args, "request-id");
  const emit: CliEmitter = (data, human) => ({ text: json ? formatJsonOk(data) : human });

  if (command === "completion") {
    const shell = requireArg(rest[0], "completion <bash|zsh|fish|powershell>");
    return { text: renderCompletion(shell) };
  }
  if (command === "daemon") {
    return handleDaemonCommand(rest[0], args, profile, emit);
  }

  const client = await LodeClient.connect({ profile });
  try {
    if (command === "workspace") {
      return await handleWorkspaceCommand(client, rest, args, emit);
    }
    const workspace = await client.resolveWorkspace(workspaceFlag);
    return await handleAppCommand(client, workspace, command!, rest, args, requestId, emit, readStdin);
  } finally {
    client.close();
  }
}

async function handleAppCommand(
  client: LodeClient,
  workspace: MountedWorkspace,
  command: string,
  rest: readonly string[],
  args: ParsedCliArgs,
  requestId: string | undefined,
  emit: CliEmitter,
  readStdin?: () => Promise<string>,
): Promise<CliOutput> {
  const callOpts = requestId !== undefined ? { requestId } : {};
  switch (command) {
    case "show": {
      const target = rest[0] ?? "home";
      const { data } = await client.call(workspace.id, "show", {
        target,
        depth: intFlag(args, "depth"),
        limit: intFlag(args, "limit"),
        cursor: stringFlag(args, "cursor"),
      });
      return emit(data, formatShowResult(data));
    }
    case "search": {
      const query = requireArg(rest.join(" ").trim() || undefined, "search <query>");
      const { data } = await client.call(workspace.id, "search", {
        query,
        tag: listFlag(args, "tag")[0],
        limit: intFlag(args, "limit"),
        cursor: stringFlag(args, "cursor"),
      });
      return emit(data, formatSearchResult(data));
    }
    case "query": {
      const target = requireArg(rest[0], "query <search-node>");
      const { data } = await client.call(workspace.id, "query", {
        target,
        limit: intFlag(args, "limit"),
        cursor: stringFlag(args, "cursor"),
      });
      return emit(data, formatQueryResult(data));
    }
    case "tag":
      return handleTagCommand(client, workspace.id, rest, args, callOpts, emit);
    case "field":
      return handleFieldCommand(client, workspace.id, rest, callOpts, emit);
    case "add": {
      const text = requireArg(rest[0], "add <text>");
      const fieldList = listFlag(args, "field");
      const { data } = await client.call(
        workspace.id,
        "add",
        {
          text,
          to: stringFlag(args, "to"),
          tags: listFlag(args, "tag"),
          fields: fieldList.length > 0 ? parseFieldFlags(fieldList) : undefined,
          todo: boolFlag(args, "todo") || undefined,
          position: intFlag(args, "pos"),
        },
        callOpts,
      );
      return emit(data, `${formatNodeLine(data.node)}\n`);
    }
    case "journal": {
      const { data } = await client.call(
        workspace.id,
        "journal",
        {
          date: rest[0],
          add: stringFlag(args, "add"),
          depth: intFlag(args, "depth"),
          create: boolFlag(args, "create") || undefined,
        },
        callOpts,
      );
      if (data.added !== undefined) {
        return emit(data, `${formatNodeLine(data.added)}\n`);
      }
      return !data.exists || data.node === undefined
        ? emit(data, `No journal entry for ${data.date}.\n`)
        : emit(
            data,
            formatShowResult({ node: data.node, children: data.children, totalChildren: data.children.length }),
          );
    }
    case "edit": {
      const target = requireArg(rest[0], "edit <node> <text>");
      const text = requireArg(rest.slice(1).join(" "), "edit <node> <text>");
      const { data } = await client.call(workspace.id, "edit", { target, text }, callOpts);
      return emit(data, `${formatNodeLine(data.node)}\n`);
    }
    case "done": {
      const target = requireArg(rest[0], "done <node> [--open|--toggle]");
      const state = boolFlag(args, "open") ? "open" : boolFlag(args, "toggle") ? "toggle" : "done";
      const { data } = await client.call(workspace.id, "done", { target, state }, callOpts);
      return emit(data, `${formatNodeLine(data.node)}\n`);
    }
    case "mv": {
      const target = requireArg(rest[0], "mv <node> <to>");
      const to = requireArg(rest[1], "mv <node> <to>");
      const { data } = await client.call(
        workspace.id,
        "move",
        { target, to, from: stringFlag(args, "from"), position: intFlag(args, "pos") },
        callOpts,
      );
      return emit(data, `Moved ${data.node.id} -> ${data.to}\n`);
    }
    case "rm": {
      const target = requireArg(rest[0], "rm <node> [--from <parent>]");
      const { data } = await client.call(workspace.id, "remove", { target, from: stringFlag(args, "from") }, callOpts);
      return emit(data, data.trashed ? `Trashed ${data.removed}\n` : `Removed reference ${data.removed}\n`);
    }
    case "export": {
      const { data } = await client.call(workspace.id, "export", { target: rest[0], depth: intFlag(args, "depth") });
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
      const { data } = await client.call(workspace.id, "import", { to: stringFlag(args, "to"), nodes }, callOpts);
      return emit(data, `Imported ${data.created.length} node(s) into ${data.parent}\n`);
    }
    default:
      throw new LodeAppError("INVALID_INPUT", `Unknown command "${command}". Run "lode --help" for usage.`);
  }
}

async function handleTagCommand(
  client: LodeClient,
  workspaceId: MountedWorkspace["id"],
  rest: readonly string[],
  args: ParsedCliArgs,
  callOpts: Readonly<{ requestId?: string }>,
  emit: CliEmitter,
): Promise<CliOutput> {
  const [sub, target, tag] = rest;
  switch (sub ?? "") {
    case "list": {
      const { data } = await client.call(workspaceId, "tag.list", {});
      return emit(data, formatTagList(data));
    }
    case "add": {
      const nodeId = requireArg(target, "tag add <node> <tag>");
      const tagSpec = requireArg(tag, "tag add <node> <tag>");
      const { data } = await client.call(
        workspaceId,
        "tag.add",
        { target: nodeId, tag: tagSpec, create: !boolFlag(args, "no-create") },
        callOpts,
      );
      return emit(data, `${formatNodeLine(data.node)}\n`);
    }
    case "rm": {
      const nodeId = requireArg(target, "tag rm <node> <tag>");
      const tagSpec = requireArg(tag, "tag rm <node> <tag>");
      const { data } = await client.call(workspaceId, "tag.remove", { target: nodeId, tag: tagSpec }, callOpts);
      return emit(data, `${formatNodeLine(data.node)}\n`);
    }
    default:
      throw new LodeAppError("INVALID_INPUT", "Usage: lode tag <list|add|rm>");
  }
}

async function handleFieldCommand(
  client: LodeClient,
  workspaceId: MountedWorkspace["id"],
  rest: readonly string[],
  callOpts: Readonly<{ requestId?: string }>,
  emit: CliEmitter,
): Promise<CliOutput> {
  const [sub, target, field, ...valueParts] = rest;
  switch (sub ?? "") {
    case "list": {
      const { data } = await client.call(workspaceId, "field.list", {});
      return emit(data, formatFieldList(data));
    }
    case "set": {
      const nodeId = requireArg(target, "field set <node> <field> <value>");
      const fieldSpec = requireArg(field, "field set <node> <field> <value>");
      const value = valueParts.join(" ");
      const { data } = await client.call(
        workspaceId,
        "field.set",
        { target: nodeId, field: fieldSpec, value },
        callOpts,
      );
      return emit(data, `${data.field.fieldName}: ${data.field.values.join(", ") || "(empty)"}\n`);
    }
    default:
      throw new LodeAppError("INVALID_INPUT", "Usage: lode field <list|set>");
  }
}
