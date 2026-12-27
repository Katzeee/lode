// Purpose: Defines the single plan+commit App API operation shape unifying dry-run validation and real execution.

import type { CommandOrigin, NodeId, Workspace } from "@lode/core";
import type { AppMethod, AppMethodMap } from "./contract.ts";
import type { QueryPort } from "./ports.ts";

export type AppPlanContext = Readonly<{
  workspace: Workspace;
  now?: Date;
}>;

export type AppExecContext = AppPlanContext &
  Readonly<{
    queryPort: QueryPort;
    origin: CommandOrigin;
  }>;

export type DryRunPreview = Readonly<{
  wouldApply: boolean;
  summary: string;
  target?: NodeId;
  parent?: string;
  details?: Readonly<Record<string, unknown>>;
}>;

export type CompiledReadOp<M extends AppMethod> = Readonly<{
  kind: "read";
  run: (
    ctx: AppExecContext,
    params: AppMethodMap[M]["params"],
  ) => AppMethodMap[M]["result"] | Promise<AppMethodMap[M]["result"]>;
}>;

export type CompiledWriteOp<M extends AppMethod> = Readonly<{
  kind: "write";
  preview: (ctx: AppPlanContext, params: AppMethodMap[M]["params"]) => DryRunPreview;
  run: (ctx: AppExecContext, params: AppMethodMap[M]["params"]) => AppMethodMap[M]["result"];
}>;

export type CompiledAppOp<M extends AppMethod> = CompiledReadOp<M> | CompiledWriteOp<M>;

export function readOp<M extends AppMethod>(run: CompiledReadOp<M>["run"]): CompiledReadOp<M> {
  return { kind: "read", run };
}

export function writeOp<M extends AppMethod, Plan>(
  plan: (ctx: AppPlanContext, params: AppMethodMap[M]["params"]) => Readonly<{ preview: DryRunPreview; plan: Plan }>,
  commit: (ctx: AppExecContext, plan: Plan, params: AppMethodMap[M]["params"]) => AppMethodMap[M]["result"],
): CompiledWriteOp<M> {
  return {
    kind: "write",
    preview: (ctx, params) => plan(ctx, params).preview,
    run: (ctx, params) => commit(ctx, plan(ctx, params).plan, params),
  };
}
