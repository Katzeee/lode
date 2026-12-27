// Purpose: Plans and validates App API mutations read-only for dry-run previews without writing CRDT ops.

import { storedNode, type CommandOrigin, type Workspace } from "@lode/core";
import { getAppOperation, LodeAppError, type AppMethod, type AppMethodMap, type DryRunResult } from "./contract.ts";
import {
  planExistingTuple,
  readPublishedCatalog,
  resolveTagInCatalog,
  validateFieldWritePlan,
  validateNodeSpecs,
} from "./field-write.ts";
import { normalizeDepth, plainName } from "./reads.ts";
import { normalizeJournalDate, planWriteParent, resolveReadTarget, type ParentPlan } from "./target.ts";

type DryRunContext = Readonly<{ workspace: Workspace; now?: Date }>;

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
  query: () => readOnlyDryRun("query"),
  "tag.list": () => readOnlyDryRun("tag.list"),
  "field.list": () => readOnlyDryRun("field.list"),
  export: () => readOnlyDryRun("export"),
  "history.status": () => readOnlyDryRun("history.status"),
  add: ({ workspace, now }, params) => {
    validatePosition(params.position);
    const parentPlan = planWriteParent(workspace, params.to ?? "home", now);
    const catalog = readPublishedCatalog(workspace);
    validateNodeSpecs(catalog, [{ name: params.text, tags: params.tags, todo: params.todo, fields: params.fields }]);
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
  journal: ({ workspace, now }, params) => {
    const date = normalizeJournalDate(params.date, now);
    normalizeDepth(params.depth, 1);
    const exists = workspace.findJournalPart(date, "day") !== undefined;
    if (params.add !== undefined) {
      return {
        dryRun: true,
        method: "journal",
        mutating: true,
        wouldApply: true,
        parent: `journal:${date}`,
        summary: exists
          ? `Would append "${params.add}" to journal ${date}.`
          : `Would create journal ${date} and append "${params.add}".`,
      };
    }
    const wouldCreate = Boolean(params.create) && !exists;
    return {
      dryRun: true,
      method: "journal",
      mutating: true,
      wouldApply: wouldCreate,
      parent: `journal:${date}`,
      summary: wouldCreate ? `Would create journal ${date}.` : `Journal ${date} needs no write.`,
    };
  },
  edit: ({ workspace, now }, params) => {
    const target = resolveReadTarget(workspace, params.target, now);
    const header = workspace.readNodeHeader(target);
    if (!header.canEditName) {
      throw new LodeAppError("FORBIDDEN", "This node name cannot be edited");
    }
    const before = plainName(header.name);
    const wouldApply = before !== params.text;
    return {
      dryRun: true,
      method: "edit",
      mutating: true,
      wouldApply,
      target,
      summary: wouldApply
        ? `Would rename ${target} from "${before}" to "${params.text}".`
        : `Node ${target} already has text "${params.text}".`,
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
  "tag.add": ({ workspace, now }, params) => {
    const target = resolveReadTarget(workspace, params.target, now);
    const catalog = readPublishedCatalog(workspace);
    const resolved = resolveTagInCatalog(catalog, new Map(), params.tag, params.create !== false);
    const alreadyTagged =
      resolved !== undefined &&
      workspace.readNodeHeader(target).tags.some((tag) => workspace.readStableId(tag.node) === resolved.id);
    return {
      dryRun: true,
      method: "tag.add",
      mutating: true,
      wouldApply: !alreadyTagged,
      target,
      summary: alreadyTagged
        ? `Node ${target} already has tag "${resolved.name}".`
        : resolved !== undefined
          ? `Would apply tag "${resolved.name}" (${resolved.id}) to ${target}.`
          : `Would create and apply tag "${params.tag.trim()}" to ${target}.`,
    };
  },
  "tag.remove": ({ workspace, now }, params) => {
    const target = resolveReadTarget(workspace, params.target, now);
    const spec = params.tag.trim();
    if (spec === "") {
      throw new LodeAppError("INVALID_INPUT", "Tag name or id must not be empty");
    }
    const lowered = spec.toLowerCase();
    const header = workspace.readNodeHeader(target);
    const exact = header.tags.find((tag) => storedNode(tag.node) === spec);
    let matched = exact;
    if (matched === undefined) {
      const byName = header.tags.filter((tag) => plainName(tag.name).toLowerCase() === lowered);
      if (byName.length > 1) {
        throw new LodeAppError(
          "CONFLICT",
          `Ambiguous supertag "${spec}" matches ${byName.length} tags on node ${target}`,
          {
            hint: "Specify the exact supertag NodeId instead of its name.",
            candidates: byName.map((tag) => ({ id: storedNode(tag.node), name: plainName(tag.name) })),
          },
        );
      }
      matched = byName[0];
    }
    if (matched === undefined) {
      throw new LodeAppError("NOT_FOUND", `Tag "${spec}" is not present on node ${target}`, {
        hint: 'Run "lode show <target>" to inspect the tags applied to this node.',
      });
    }
    return {
      dryRun: true,
      method: "tag.remove",
      mutating: true,
      wouldApply: true,
      target,
      summary: `Would remove tag "${plainName(matched.name)}" (${storedNode(matched.node)}) from ${target}.`,
    };
  },
  "field.set": ({ workspace, now }, params) => {
    const target = resolveReadTarget(workspace, params.target, now);
    const catalog = readPublishedCatalog(workspace);
    const existing = planExistingTuple(workspace, target, params.field);
    validateFieldWritePlan(catalog, params.field, params.value, existing);
    return {
      dryRun: true,
      method: "field.set",
      mutating: true,
      wouldApply: true,
      target,
      summary: `Would set field "${params.field.trim()}" to "${params.value}" on ${target}.`,
    };
  },
  import: ({ workspace, now }, params) => {
    if (!Array.isArray(params.nodes) || params.nodes.length === 0) {
      throw new LodeAppError("INVALID_INPUT", "Import requires a non-empty nodes array");
    }
    const parent = formatParentPlan(planWriteParent(workspace, params.to ?? "home", now));
    const catalog = readPublishedCatalog(workspace);
    const count = validateNodeSpecs(catalog, params.nodes);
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
