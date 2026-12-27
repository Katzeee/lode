// Purpose: Dispatches transport-agnostic App API methods against a hot Workspace replica and QueryPort via an exhaustive handler map.

import type { CommandOrigin, Workspace } from "@lode/core";
import { getAppOperation, LodeAppError, type AppMethod, type AppMethodMap } from "./contract.ts";
import {
  fieldSetUseCase,
  historyRedoUseCase,
  historyStatusUseCase,
  historyUndoUseCase,
  importUseCase,
  tagAddUseCase,
  tagRemoveUseCase,
} from "./extra-mutations.ts";
import { addUseCase, doneUseCase, editUseCase, journalUseCase, moveUseCase, removeUseCase } from "./mutations.ts";
import type { QueryPort } from "./ports.ts";
import {
  exportUseCase,
  listFieldsUseCase,
  listTagsUseCase,
  queryUseCase,
  searchUseCase,
  showUseCase,
} from "./reads.ts";

export type ExecuteAppOptions = Readonly<{
  origin?: CommandOrigin;
  now?: Date;
}>;

type AppHandlerContext = Readonly<{
  workspace: Workspace;
  queryPort: QueryPort;
  origin: CommandOrigin;
  now?: Date;
}>;

type AppHandlerMap = {
  [M in AppMethod]: (
    ctx: AppHandlerContext,
    params: AppMethodMap[M]["params"],
  ) => AppMethodMap[M]["result"] | Promise<AppMethodMap[M]["result"]>;
};

const APP_HANDLERS: AppHandlerMap = {
  show: (ctx, params) => showUseCase(ctx.workspace, params, ctx.now),
  search: (ctx, params) => searchUseCase(ctx.workspace, ctx.queryPort, params),
  query: (ctx, params) => queryUseCase(ctx.workspace, params, ctx.now),
  "tag.list": (ctx) => listTagsUseCase(ctx.workspace),
  "field.list": (ctx) => listFieldsUseCase(ctx.workspace),
  add: (ctx, params) => addUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  journal: (ctx, params) => journalUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  edit: (ctx, params) => editUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  done: (ctx, params) => doneUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  move: (ctx, params) => moveUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  remove: (ctx, params) => removeUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  "tag.add": (ctx, params) => tagAddUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  "tag.remove": (ctx, params) => tagRemoveUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  "field.set": (ctx, params) => fieldSetUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  export: (ctx, params) => exportUseCase(ctx.workspace, params, ctx.now),
  import: (ctx, params) => importUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  "history.status": (ctx) => historyStatusUseCase(ctx.workspace),
  "history.undo": (ctx) => historyUndoUseCase(ctx.workspace),
  "history.redo": (ctx) => historyRedoUseCase(ctx.workspace),
};

/** Exhaustively executes one App API method against `workspace` and `queryPort`. */
export async function executeAppMethod<M extends AppMethod>(
  workspace: Workspace,
  queryPort: QueryPort,
  method: M,
  params: AppMethodMap[M]["params"],
  options: ExecuteAppOptions = {},
): Promise<AppMethodMap[M]["result"]> {
  if (!Object.hasOwn(APP_HANDLERS, method)) {
    throw new LodeAppError("UNSUPPORTED", `Unsupported App API method: ${String(method)}`);
  }
  const origin: CommandOrigin = options.origin ?? "automation";
  if (getAppOperation(method).requiresInteractive && origin !== "user") {
    throw new LodeAppError("FORBIDDEN", `Method "${method}" requires an interactive user session`, {
      hint: "Automation clients (CLI/MCP) cannot modify interactive device Undo history.",
    });
  }
  const ctx: AppHandlerContext = {
    workspace,
    queryPort,
    origin,
    now: options.now,
  };
  const handler: (
    context: AppHandlerContext,
    input: AppMethodMap[M]["params"],
  ) => AppMethodMap[M]["result"] | Promise<AppMethodMap[M]["result"]> = APP_HANDLERS[method];
  return handler(ctx, params);
}
