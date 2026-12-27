// Purpose: Plans and validates Field Definition and LiveSearch App API dry-run previews and combines schema planners.

import { LodeAppError, type AppMethodMap, type DryRunResult } from "./contract.ts";
import { readOnlyDryRun, TAG_DRY_RUN_PLANNERS, type DryRunContext } from "./dry-run-tags.ts";
import {
  planFieldWrite,
  readHostFieldScope,
  readPublishedCatalog,
  resolveFieldConfigPatch,
  resolveFieldInScope,
} from "./field-write.ts";
import { compileQueryClauses } from "./query-ops.ts";
import { planWriteParent, resolveFieldTarget, resolveReadTarget, type ParentPlan } from "./target.ts";

export type { DryRunContext } from "./dry-run-tags.ts";

type FieldQueryDryRunMethod =
  | "field.list"
  | "field.show"
  | "field.create"
  | "field.config"
  | "field.option.list"
  | "field.option.add"
  | "field.option.remove"
  | "field.source.add"
  | "field.source.remove"
  | "field.publish"
  | "field.set"
  | "field.clear"
  | "query.run"
  | "query.eval"
  | "query.create"
  | "query.edit";

type FieldQueryDryRunMap = {
  [M in FieldQueryDryRunMethod]: (ctx: DryRunContext, params: AppMethodMap[M]["params"]) => DryRunResult;
};

function formatParentPlan(plan: ParentPlan): string {
  return plan.kind === "date" ? `journal:${plan.date}` : plan.id;
}

const FIELD_QUERY_DRY_RUN_PLANNERS: FieldQueryDryRunMap = {
  "field.list": () => readOnlyDryRun("field.list"),
  "field.show": () => readOnlyDryRun("field.show"),
  "field.option.list": () => readOnlyDryRun("field.option.list"),
  "query.run": () => readOnlyDryRun("query.run"),
  "query.eval": () => readOnlyDryRun("query.eval"),
  "field.create": ({ workspace }, params) => {
    const name = params.name.trim();
    if (name === "") {
      throw new LodeAppError("INVALID_INPUT", "Field name must not be empty");
    }
    if (params.config !== undefined) {
      resolveFieldConfigPatch(workspace, params.config);
    }
    return {
      dryRun: true,
      method: "field.create",
      mutating: true,
      wouldApply: true,
      summary: `Would create published field "${name}" in Schema.`,
    };
  },
  "field.config": ({ workspace }, params) => {
    const fieldId = resolveFieldTarget(workspace, params.field, params.on);
    resolveFieldConfigPatch(workspace, params.patch);
    return {
      dryRun: true,
      method: "field.config",
      mutating: true,
      wouldApply: true,
      target: fieldId,
      summary: `Would update configuration on field ${fieldId}.`,
    };
  },
  "field.option.add": ({ workspace }, params) => {
    if (params.names.length === 0) {
      throw new LodeAppError("INVALID_INPUT", "At least one option name is required");
    }
    const fieldId = resolveFieldTarget(workspace, params.field, params.on);
    return {
      dryRun: true,
      method: "field.option.add",
      mutating: true,
      wouldApply: true,
      target: fieldId,
      summary: `Would add ${params.names.length} option(s) to field ${fieldId}.`,
    };
  },
  "field.option.remove": ({ workspace }, params) => {
    const fieldId = resolveFieldTarget(workspace, params.field, params.on);
    return {
      dryRun: true,
      method: "field.option.remove",
      mutating: true,
      wouldApply: true,
      target: fieldId,
      summary: `Would remove option "${params.option}" from field ${fieldId}.`,
    };
  },
  "field.source.add": ({ workspace, now }, params) => {
    const fieldId = resolveFieldTarget(workspace, params.field, params.on);
    const sourceId = resolveReadTarget(workspace, params.source, now);
    return {
      dryRun: true,
      method: "field.source.add",
      mutating: true,
      wouldApply: true,
      target: fieldId,
      summary: `Would add option source ${sourceId} to field ${fieldId}.`,
    };
  },
  "field.source.remove": ({ workspace, now }, params) => {
    const fieldId = resolveFieldTarget(workspace, params.field, params.on);
    const sourceId = resolveReadTarget(workspace, params.source, now);
    return {
      dryRun: true,
      method: "field.source.remove",
      mutating: true,
      wouldApply: true,
      target: fieldId,
      summary: `Would remove option source ${sourceId} from field ${fieldId}.`,
    };
  },
  "field.publish": ({ workspace }, params) => {
    const fieldId = resolveFieldTarget(workspace, params.field, params.on);
    return {
      dryRun: true,
      method: "field.publish",
      mutating: true,
      wouldApply: true,
      target: fieldId,
      summary: `Would publish field ${fieldId} to Schema.`,
    };
  },
  "field.set": ({ workspace, now }, params) => {
    const target = resolveReadTarget(workspace, params.target, now);
    const catalog = readPublishedCatalog(workspace);
    const hostScope = readHostFieldScope(workspace, catalog, target);
    planFieldWrite(catalog, hostScope, params.field, params.values, {
      allowCreate: params.create === true,
      append: params.append === true,
    });
    return {
      dryRun: true,
      method: "field.set",
      mutating: true,
      wouldApply: true,
      target,
      summary: `Would ${params.append ? "append to" : "set"} field "${params.field.trim()}" on ${target}.`,
    };
  },
  "field.clear": ({ workspace, now }, params) => {
    const target = resolveReadTarget(workspace, params.target, now);
    const catalog = readPublishedCatalog(workspace);
    const hostScope = readHostFieldScope(workspace, catalog, target);
    const entry = resolveFieldInScope(catalog, hostScope, params.field, false)!;
    return {
      dryRun: true,
      method: "field.clear",
      mutating: true,
      wouldApply: true,
      target,
      summary: `Would clear field "${entry.name}" (${entry.id}) on ${target}.`,
    };
  },
  "query.create": ({ workspace, now }, params) => {
    if (params.name.trim() === "") {
      throw new LodeAppError("INVALID_INPUT", "Live search name must not be empty");
    }
    const parent = formatParentPlan(planWriteParent(workspace, params.to ?? "home", now));
    compileQueryClauses(workspace, params.clauses, now);
    return {
      dryRun: true,
      method: "query.create",
      mutating: true,
      wouldApply: true,
      parent,
      summary: `Would create live search "${params.name.trim()}" under ${parent}.`,
    };
  },
  "query.edit": ({ workspace, now }, params) => {
    const target = resolveReadTarget(workspace, params.target, now);
    if (workspace.readLiveSearch(target) === undefined) {
      throw new LodeAppError("INVALID_INPUT", `Node ${target} is not a live search node`);
    }
    compileQueryClauses(workspace, params.clauses, now);
    return {
      dryRun: true,
      method: "query.edit",
      mutating: true,
      wouldApply: true,
      target,
      summary: `Would ${params.append ? "append clauses to" : "replace clauses on"} live search ${target}.`,
    };
  },
};

export const SCHEMA_DRY_RUN_PLANNERS = {
  ...TAG_DRY_RUN_PLANNERS,
  ...FIELD_QUERY_DRY_RUN_PLANNERS,
};
