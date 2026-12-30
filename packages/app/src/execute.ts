// Purpose: Dispatches both real App API execution and read-only dry-run previews from one exhaustive plan+commit map.

import type { CommandOrigin, Workspace } from "@lode/core";
import {
  getAppOperation,
  LodeAppError,
  type APP_OPERATIONS,
  type AppMethod,
  type AppMethodMap,
  type DryRunResult,
} from "./contract.ts";
import type { AppExecContext, AppPlanContext, CompiledAppOp, CompiledReadOp, CompiledWriteOp } from "./op-types.ts";
import { FIELD_OPS } from "./ops-fields.ts";
import { JOURNAL_IMPORT_HISTORY_OPS } from "./ops-journal-import.ts";
import { OUTLINE_OPS } from "./ops-outline.ts";
import { QUERY_OPS } from "./ops-query.ts";
import { SETTINGS_OPS } from "./ops-settings.ts";
import { TAG_EXTRA_OPS } from "./ops-tag-extras.ts";
import { TAG_FIELD_OPS } from "./ops-tag-fields.ts";
import { TAG_OPS } from "./ops-tags.ts";
import type { QueryPort } from "./ports.ts";
import { assertBooleanOption } from "./resolve.ts";

export type ExecuteAppOptions = Readonly<{
  origin?: CommandOrigin;
  now?: Date;
}>;

export type DryRunAppOptions = ExecuteAppOptions;

// Cross-checks every registry entry's `mutating` flag against its readOp/writeOp implementation at compile time.
type AppOpMap = {
  [M in AppMethod]: (typeof APP_OPERATIONS)[M]["mutating"] extends true ? CompiledWriteOp<M> : CompiledReadOp<M>;
};

const APP_OPS: AppOpMap = {
  ...OUTLINE_OPS,
  ...JOURNAL_IMPORT_HISTORY_OPS,
  ...TAG_OPS,
  ...TAG_FIELD_OPS,
  ...TAG_EXTRA_OPS,
  ...FIELD_OPS,
  ...QUERY_OPS,
  ...SETTINGS_OPS,
};

function validateAppCall(method: AppMethod, origin: CommandOrigin, params: Readonly<Record<string, unknown>>): void {
  if (!Object.hasOwn(APP_OPS, method)) {
    throw new LodeAppError("UNSUPPORTED", `Unsupported App API method: ${String(method)}`);
  }
  const spec = getAppOperation(method);
  if (spec.requiresInteractive && origin !== "user") {
    throw new LodeAppError("FORBIDDEN", `Method "${method}" requires an interactive user session`, {
      hint: "Automation clients (CLI/MCP) cannot modify interactive device Undo history.",
    });
  }
  if (typeof params !== "object" || params === null || Array.isArray(params)) {
    throw new LodeAppError("INVALID_INPUT", "Operation parameters must be an object");
  }
  for (const [name, { type }] of Object.entries(spec.paramsSchema.properties)) {
    const types = Array.isArray(type) ? type : [type];
    if (types.includes("boolean") && !(types.includes("null") && params[name] === null)) {
      assertBooleanOption(params[name], name);
    }
  }
}

/** Validates and previews an App API method without modifying CRDT state using the operation's single plan step. */
export function dryRunAppMethod<M extends AppMethod>(
  workspace: Workspace,
  method: M,
  params: AppMethodMap[M]["params"],
  options: DryRunAppOptions = {},
): DryRunResult {
  const origin: CommandOrigin = options.origin ?? "automation";
  validateAppCall(method, origin, params);
  const spec = getAppOperation(method);
  const op: CompiledAppOp<M> = APP_OPS[method];
  if (op.kind === "read") {
    return {
      dryRun: true,
      method,
      mutating: false,
      wouldApply: false,
      summary: `Read-only operation "${method}" makes no workspace changes.`,
    };
  }
  const planCtx: AppPlanContext = { workspace, now: options.now ?? new Date() };
  return { dryRun: true, method, mutating: spec.mutating, ...op.preview(planCtx, params) };
}

/** Exhaustively executes one App API method against `workspace` and `queryPort`. */
export async function executeAppMethod<M extends AppMethod>(
  workspace: Workspace,
  queryPort: QueryPort,
  method: M,
  params: AppMethodMap[M]["params"],
  options: ExecuteAppOptions = {},
): Promise<AppMethodMap[M]["result"]> {
  const origin: CommandOrigin = options.origin ?? "automation";
  validateAppCall(method, origin, params);
  const ctx: AppExecContext = { workspace, queryPort, origin, now: options.now ?? new Date() };
  const op: CompiledAppOp<M> = APP_OPS[method];
  return op.run(ctx, params);
}
