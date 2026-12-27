// Purpose: Dispatches transport-agnostic App API methods against a hot Workspace replica and QueryPort via an exhaustive handler map.

import type { CommandOrigin, Workspace } from "@lode/core";
import { getAppOperation, LodeAppError, type AppMethod, type AppMethodMap } from "./contract.ts";
import {
  addUseCase,
  doneUseCase,
  editUseCase,
  historyRedoUseCase,
  historyStatusUseCase,
  historyUndoUseCase,
  importUseCase,
  journalAddUseCase,
  journalReadUseCase,
  moveUseCase,
  removeUseCase,
} from "./mutations.ts";
import type { QueryPort } from "./ports.ts";
import { queryCreateUseCase, queryEditUseCase, queryEvalUseCase, queryRunUseCase } from "./query-ops.ts";
import { exportUseCase, searchUseCase, showUseCase } from "./reads.ts";
import {
  fieldClearUseCase,
  fieldConfigUseCase,
  fieldCreateUseCase,
  fieldOptionAddUseCase,
  fieldOptionRemoveUseCase,
  fieldPublishUseCase,
  fieldSetUseCase,
  fieldSourceAddUseCase,
  fieldSourceRemoveUseCase,
} from "./schema-fields.ts";
import {
  listFieldOptionsUseCase,
  listFieldsUseCase,
  listTagsUseCase,
  listTagTabsUseCase,
  showFieldUseCase,
  showTagUseCase,
} from "./schema-reads.ts";
import {
  tagCreateUseCase,
  tagDoneMappingClearUseCase,
  tagDoneMappingSetUseCase,
  tagExtendsAddUseCase,
  tagExtendsRemoveUseCase,
  tagFieldAddUseCase,
  tagFieldMoveUseCase,
  tagFieldRemoveUseCase,
  tagTabAddUseCase,
  tagTabRemoveUseCase,
  tagTabReorderUseCase,
} from "./schema-tags.ts";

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
  "journal.read": (ctx, params) => journalReadUseCase(ctx.workspace, params, ctx.now),
  "journal.add": (ctx, params) => journalAddUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  add: (ctx, params) => addUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  edit: (ctx, params) => editUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  done: (ctx, params) => doneUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  move: (ctx, params) => moveUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  remove: (ctx, params) => removeUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  "tag.list": (ctx) => listTagsUseCase(ctx.workspace),
  "tag.show": (ctx, params) => showTagUseCase(ctx.workspace, params),
  "tag.create": (ctx, params) => tagCreateUseCase(ctx.workspace, params, ctx.origin),
  "tag.extends.add": (ctx, params) => tagExtendsAddUseCase(ctx.workspace, params, ctx.origin),
  "tag.extends.remove": (ctx, params) => tagExtendsRemoveUseCase(ctx.workspace, params, ctx.origin),
  "tag.field.add": (ctx, params) => tagFieldAddUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  "tag.field.remove": (ctx, params) => tagFieldRemoveUseCase(ctx.workspace, params, ctx.origin),
  "tag.field.move": (ctx, params) => tagFieldMoveUseCase(ctx.workspace, params, ctx.origin),
  "tag.doneMapping.set": (ctx, params) => tagDoneMappingSetUseCase(ctx.workspace, params, ctx.origin),
  "tag.doneMapping.clear": (ctx, params) => tagDoneMappingClearUseCase(ctx.workspace, params, ctx.origin),
  "tag.tab.list": (ctx, params) => listTagTabsUseCase(ctx.workspace, params),
  "tag.tab.add": (ctx, params) => tagTabAddUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  "tag.tab.remove": (ctx, params) => tagTabRemoveUseCase(ctx.workspace, params, ctx.origin),
  "tag.tab.reorder": (ctx, params) => tagTabReorderUseCase(ctx.workspace, params, ctx.origin),
  "field.list": (ctx, params) => listFieldsUseCase(ctx.workspace, params),
  "field.show": (ctx, params) => showFieldUseCase(ctx.workspace, params),
  "field.create": (ctx, params) => fieldCreateUseCase(ctx.workspace, params, ctx.origin),
  "field.config": (ctx, params) => fieldConfigUseCase(ctx.workspace, params, ctx.origin),
  "field.option.list": (ctx, params) => listFieldOptionsUseCase(ctx.workspace, params),
  "field.option.add": (ctx, params) => fieldOptionAddUseCase(ctx.workspace, params, ctx.origin),
  "field.option.remove": (ctx, params) => fieldOptionRemoveUseCase(ctx.workspace, params, ctx.origin),
  "field.source.add": (ctx, params) => fieldSourceAddUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  "field.source.remove": (ctx, params) => fieldSourceRemoveUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  "field.publish": (ctx, params) => fieldPublishUseCase(ctx.workspace, params, ctx.origin),
  "field.set": (ctx, params) => fieldSetUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  "field.clear": (ctx, params) => fieldClearUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  "query.run": (ctx, params) => queryRunUseCase(ctx.workspace, params, ctx.now),
  "query.eval": (ctx, params) => queryEvalUseCase(ctx.workspace, params, ctx.now),
  "query.create": (ctx, params) => queryCreateUseCase(ctx.workspace, params, ctx.origin, ctx.now),
  "query.edit": (ctx, params) => queryEditUseCase(ctx.workspace, params, ctx.origin, ctx.now),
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
