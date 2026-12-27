// Purpose: Plans and validates App API mutations read-only for dry-run previews without writing CRDT ops.

import type { CommandOrigin, NodeId, Workspace } from "@lode/core";
import {
  getAppOperation,
  LodeAppError,
  type AppMethod,
  type AppMethodMap,
  type DryRunResult,
  type TagRef,
} from "./contract.ts";
import { SCHEMA_DRY_RUN_PLANNERS, type DryRunContext } from "./dry-run-schema.ts";
import {
  normalizeFieldValues,
  planFieldWrite,
  readHostFieldScope,
  readPublishedCatalog,
  resolveFieldInScope,
  resolveTagInCatalog,
  validateNodeSpecs,
} from "./field-write.ts";
import { normalizeDepth, plainName } from "./reads.ts";
import { normalizeJournalDate, planWriteParent, resolveReadTarget, stripTagPrefix, type ParentPlan } from "./target.ts";

type DryRunPlannerMap = {
  [M in AppMethod]: (ctx: DryRunContext, params: AppMethodMap[M]["params"]) => DryRunResult;
};

function formatParentPlan(plan: ParentPlan): string {
  return plan.kind === "date" ? `journal:${plan.date}` : plan.id;
}

function validatePosition(position: number | undefined): void {
  if (position !== undefined && (!Number.isInteger(position) || position < 0)) {
    throw new LodeAppError("INVALID_INPUT", "Position must be a non-negative integer");
  }
}

const readOnlyDryRun = (method: AppMethod): DryRunResult => ({
  dryRun: true,
  method,
  mutating: false,
  wouldApply: false,
  summary: `Read-only operation "${method}" makes no workspace changes.`,
});

const DRY_RUN_PLANNERS: DryRunPlannerMap = {
  show: () => readOnlyDryRun("show"),
  search: () => readOnlyDryRun("search"),
  "journal.read": () => readOnlyDryRun("journal.read"),
  export: () => readOnlyDryRun("export"),
  "history.status": () => readOnlyDryRun("history.status"),
  ...SCHEMA_DRY_RUN_PLANNERS,
  add: ({ workspace, now }, params) => {
    validatePosition(params.position);
    const parentPlan = planWriteParent(workspace, params.to ?? "home", now);
    const catalog = readPublishedCatalog(workspace);
    validateNodeSpecs(
      workspace,
      catalog,
      [{ name: params.text, tags: params.tags, todo: params.todo, fields: params.fields }],
      { createTag: params.createTag === true, createField: params.createField === true },
    );
    const parent = formatParentPlan(parentPlan);
    return {
      dryRun: true,
      method: "add",
      mutating: true,
      wouldApply: true,
      parent,
      summary: `Would add "${params.text}" under ${parent}.`,
      details: {
        tags: params.tags ?? [],
        fields: params.fields ?? {},
        todo: Boolean(params.todo),
        ...(params.position !== undefined ? { position: params.position } : {}),
      },
    };
  },
  "journal.add": ({ workspace, now }, params) => {
    const date = normalizeJournalDate(params.date, now);
    normalizeDepth(params.depth, 1);
    const exists = workspace.findJournalPart(date, "day") !== undefined;
    if (params.text !== undefined) {
      return {
        dryRun: true,
        method: "journal.add",
        mutating: true,
        wouldApply: true,
        parent: `journal:${date}`,
        summary: exists
          ? `Would append "${params.text}" to journal ${date}.`
          : `Would create journal ${date} and append "${params.text}".`,
      };
    }
    return {
      dryRun: true,
      method: "journal.add",
      mutating: true,
      wouldApply: !exists,
      parent: `journal:${date}`,
      summary: exists ? `Journal ${date} already exists.` : `Would create journal ${date}.`,
    };
  },
  edit: ({ workspace, now }, params) => {
    const target = resolveReadTarget(workspace, params.target, now);
    const header = workspace.readNodeHeader(target);
    if (params.text !== undefined && !header.canEditName) {
      throw new LodeAppError("FORBIDDEN", "This node name cannot be edited");
    }
    const catalog = readPublishedCatalog(workspace);
    const extraTagIds: NodeId[] = [];
    const tempCreated = new Map<string, TagRef>();
    for (const tag of params.addTags ?? []) {
      const resolved = resolveTagInCatalog(catalog, tempCreated, tag, params.createTag === true);
      if (resolved !== undefined) {
        extraTagIds.push(resolved.id);
      } else {
        const clean = stripTagPrefix(tag);
        tempCreated.set(clean.toLowerCase(), { id: `pending:${clean}` as NodeId, name: clean });
      }
    }
    const fieldScope = readHostFieldScope(workspace, catalog, target, extraTagIds);
    for (const [field, value] of Object.entries(params.fields ?? {})) {
      planFieldWrite(catalog, fieldScope, field, normalizeFieldValues(value), {
        allowCreate: params.createField === true,
        append: false,
      });
    }
    for (const [field, value] of Object.entries(params.appendFields ?? {})) {
      planFieldWrite(catalog, fieldScope, field, normalizeFieldValues(value), {
        allowCreate: params.createField === true,
        append: true,
      });
    }
    for (const field of params.clearFields ?? []) {
      resolveFieldInScope(catalog, fieldScope, field, false);
    }
    const before = plainName(header.name);
    const hasChanges =
      (params.text !== undefined && params.text !== before) ||
      (params.addTags?.length ?? 0) > 0 ||
      (params.removeTags?.length ?? 0) > 0 ||
      Object.keys(params.fields ?? {}).length > 0 ||
      Object.keys(params.appendFields ?? {}).length > 0 ||
      (params.clearFields?.length ?? 0) > 0 ||
      params.showCheckbox !== undefined ||
      params.done !== undefined;
    return {
      dryRun: true,
      method: "edit",
      mutating: true,
      wouldApply: hasChanges,
      target,
      summary: hasChanges ? `Would update node ${target}.` : `No changes specified for node ${target}.`,
    };
  },
  done: ({ workspace, now }, params) => {
    const target = resolveReadTarget(workspace, params.target, now);
    const mode = params.state ?? "done";
    const current = workspace.readDoneState(target);
    const nextDone = mode === "toggle" ? !current.isDone : mode === "done";
    const wouldApply = nextDone !== current.isDone || (nextDone && !current.showCheckbox);
    return {
      dryRun: true,
      method: "done",
      mutating: true,
      wouldApply,
      target,
      summary: wouldApply
        ? `Would mark ${target} as ${nextDone ? "done" : "open"}.`
        : `Node ${target} is already ${nextDone ? "done" : "open"}.`,
    };
  },
  move: ({ workspace, now }, params) => {
    validatePosition(params.position);
    const target = resolveReadTarget(workspace, params.target, now);
    const fromId =
      params.from !== undefined ? resolveReadTarget(workspace, params.from, now) : workspace.readAncestors(target)[0];
    if (fromId === undefined) {
      throw new LodeAppError("CONFLICT", `Cannot determine current parent of node ${target}`);
    }
    const destination = formatParentPlan(planWriteParent(workspace, params.to, now));
    return {
      dryRun: true,
      method: "move",
      mutating: true,
      wouldApply: true,
      target,
      parent: destination,
      summary: `Would move ${target} from ${fromId} to ${destination}.`,
    };
  },
  remove: ({ workspace, now }, params) => {
    const target = resolveReadTarget(workspace, params.target, now);
    const fromId = params.from !== undefined ? resolveReadTarget(workspace, params.from, now) : undefined;
    return {
      dryRun: true,
      method: "remove",
      mutating: true,
      wouldApply: true,
      target,
      ...(fromId !== undefined ? { parent: fromId } : {}),
      summary:
        fromId !== undefined
          ? `Would remove occurrence of ${target} from ${fromId}.`
          : `Would move ${target} to Trash.`,
    };
  },
  import: ({ workspace, now }, params) => {
    if (!Array.isArray(params.nodes) || params.nodes.length === 0) {
      throw new LodeAppError("INVALID_INPUT", "Import requires a non-empty nodes array");
    }
    const parent = formatParentPlan(planWriteParent(workspace, params.to ?? "home", now));
    const catalog = readPublishedCatalog(workspace);
    const count = validateNodeSpecs(workspace, catalog, params.nodes, {
      createTag: params.createTag === true,
      createField: params.createField === true,
    });
    return {
      dryRun: true,
      method: "import",
      mutating: true,
      wouldApply: true,
      parent,
      summary: `Would import ${count} node(s) under ${parent}.`,
      details: { count },
    };
  },
  "history.undo": ({ workspace }) => {
    const wouldApply = workspace.canUndo();
    return {
      dryRun: true,
      method: "history.undo",
      mutating: true,
      wouldApply,
      summary: wouldApply ? "Would undo the latest interactive command." : "Nothing to undo.",
    };
  },
  "history.redo": ({ workspace }) => {
    const wouldApply = workspace.canRedo();
    return {
      dryRun: true,
      method: "history.redo",
      mutating: true,
      wouldApply,
      summary: wouldApply ? "Would redo the latest undone command." : "Nothing to redo.",
    };
  },
};

export type DryRunAppOptions = Readonly<{
  origin?: CommandOrigin;
  now?: Date;
}>;

/** Validates and previews an App API method without modifying CRDT state. */
export function dryRunAppMethod<M extends AppMethod>(
  workspace: Workspace,
  method: M,
  params: AppMethodMap[M]["params"],
  options: DryRunAppOptions = {},
): DryRunResult {
  if (!Object.hasOwn(DRY_RUN_PLANNERS, method)) {
    throw new LodeAppError("UNSUPPORTED", `Unsupported App API method: ${String(method)}`);
  }
  const spec = getAppOperation(method);
  const origin: CommandOrigin = options.origin ?? "automation";
  if (spec.requiresInteractive && origin !== "user") {
    throw new LodeAppError("FORBIDDEN", `Method "${method}" requires an interactive user session`, {
      hint: "Automation clients (CLI/MCP) cannot modify interactive device Undo history.",
    });
  }
  const planner: (ctx: DryRunContext, p: AppMethodMap[M]["params"]) => DryRunResult = DRY_RUN_PLANNERS[method];
  const result = planner({ workspace, now: options.now }, params);
  return { ...result, mutating: spec.mutating };
}
