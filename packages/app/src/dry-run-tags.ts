// Purpose: Plans and validates Supertag, Extends, template/optional field, done-mapping, and tab dry-run previews.

import { storedNode, type Workspace } from "@lode/core";
import { LodeAppError, type AppMethod, type AppMethodMap, type DryRunResult } from "./contract.ts";
import { resolveFieldConfigPatch } from "./field-write.ts";
import { compileQueryClauses } from "./query-ops.ts";
import { plainName } from "./reads.ts";
import { readTagTabs } from "./schema-reads.ts";
import { resolveFieldTarget, resolveReadTarget, resolveSupertagTarget } from "./target.ts";

export type DryRunContext = Readonly<{ workspace: Workspace; now?: Date }>;

type TagDryRunMethod =
  | "tag.list"
  | "tag.show"
  | "tag.create"
  | "tag.extends.add"
  | "tag.extends.remove"
  | "tag.field.add"
  | "tag.field.remove"
  | "tag.field.move"
  | "tag.doneMapping.set"
  | "tag.doneMapping.clear"
  | "tag.tab.list"
  | "tag.tab.add"
  | "tag.tab.remove"
  | "tag.tab.reorder";

type TagDryRunMap = {
  [M in TagDryRunMethod]: (ctx: DryRunContext, params: AppMethodMap[M]["params"]) => DryRunResult;
};

export const readOnlyDryRun = (method: AppMethod): DryRunResult => ({
  dryRun: true,
  method,
  mutating: false,
  wouldApply: false,
  summary: `Read-only operation "${method}" makes no workspace changes.`,
});

export const TAG_DRY_RUN_PLANNERS: TagDryRunMap = {
  "tag.list": () => readOnlyDryRun("tag.list"),
  "tag.show": () => readOnlyDryRun("tag.show"),
  "tag.tab.list": () => readOnlyDryRun("tag.tab.list"),
  "tag.create": ({ workspace }, params) => {
    const name = params.name.trim();
    if (name === "") {
      throw new LodeAppError("INVALID_INPUT", "Supertag name must not be empty");
    }
    const parents = (params.extends ?? []).map((p) => resolveSupertagTarget(workspace, p));
    return {
      dryRun: true,
      method: "tag.create",
      mutating: true,
      wouldApply: true,
      summary: `Would create supertag "#${name}"${parents.length > 0 ? ` extending ${parents.length} supertag(s)` : ""}.`,
      details: { extends: parents, showCheckbox: params.showCheckbox ?? false },
    };
  },
  "tag.extends.add": ({ workspace }, params) => {
    const tagId = resolveSupertagTarget(workspace, params.tag);
    const parentId = resolveSupertagTarget(workspace, params.parent);
    if (tagId === parentId) {
      throw new LodeAppError("INVALID_INPUT", "A supertag cannot extend itself");
    }
    const already = workspace.readNodeHeader(tagId).tags.some((t) => storedNode(t.node) === parentId);
    return {
      dryRun: true,
      method: "tag.extends.add",
      mutating: true,
      wouldApply: !already,
      target: tagId,
      summary: already ? `Supertag ${tagId} already extends ${parentId}.` : `Would make ${tagId} extend ${parentId}.`,
    };
  },
  "tag.extends.remove": ({ workspace }, params) => {
    const tagId = resolveSupertagTarget(workspace, params.tag);
    const parentId = resolveSupertagTarget(workspace, params.parent);
    const has = workspace.readNodeHeader(tagId).tags.some((t) => storedNode(t.node) === parentId);
    return {
      dryRun: true,
      method: "tag.extends.remove",
      mutating: true,
      wouldApply: has,
      target: tagId,
      summary: has
        ? `Would remove parent ${parentId} from supertag ${tagId}.`
        : `Supertag ${tagId} does not extend ${parentId}.`,
    };
  },
  "tag.field.add": ({ workspace }, params) => {
    const tagId = resolveSupertagTarget(workspace, params.tag);
    if (params.field.trim() === "") {
      throw new LodeAppError("INVALID_INPUT", "Field name or id must not be empty");
    }
    if (params.config !== undefined) {
      resolveFieldConfigPatch(workspace, params.config);
    }
    return {
      dryRun: true,
      method: "tag.field.add",
      mutating: true,
      wouldApply: true,
      target: tagId,
      summary: `Would add ${params.optional ? "optional " : ""}field "${params.field.trim()}" to supertag ${tagId}.`,
    };
  },
  "tag.field.remove": ({ workspace }, params) => {
    const tagId = resolveSupertagTarget(workspace, params.tag);
    const tagName = plainName(workspace.readNodeHeader(tagId).name);
    const fieldId = resolveFieldTarget(workspace, params.field, tagName || tagId);
    return {
      dryRun: true,
      method: "tag.field.remove",
      mutating: true,
      wouldApply: true,
      target: tagId,
      summary: `Would remove field ${fieldId} from supertag ${tagId}.`,
    };
  },
  "tag.field.move": ({ workspace }, params) => {
    const tagId = resolveSupertagTarget(workspace, params.tag);
    const tagName = plainName(workspace.readNodeHeader(tagId).name);
    const fieldId = resolveFieldTarget(workspace, params.field, tagName || tagId);
    return {
      dryRun: true,
      method: "tag.field.move",
      mutating: true,
      wouldApply: true,
      target: tagId,
      summary: `Would move field ${fieldId} on supertag ${tagId} (${params.mode}).`,
    };
  },
  "tag.doneMapping.set": ({ workspace }, params) => {
    const tagId = resolveSupertagTarget(workspace, params.tag);
    return {
      dryRun: true,
      method: "tag.doneMapping.set",
      mutating: true,
      wouldApply: true,
      target: tagId,
      summary: `Would update done-state mapping on supertag ${tagId}.`,
    };
  },
  "tag.doneMapping.clear": ({ workspace }, params) => {
    const tagId = resolveSupertagTarget(workspace, params.tag);
    return {
      dryRun: true,
      method: "tag.doneMapping.clear",
      mutating: true,
      wouldApply: true,
      target: tagId,
      summary: `Would clear done-state mapping on supertag ${tagId}.`,
    };
  },
  "tag.tab.add": ({ workspace, now }, params) => {
    const tagId = resolveSupertagTarget(workspace, params.tag);
    if (params.kind === "reference") {
      if (params.target === undefined || params.target.trim() === "") {
        throw new LodeAppError("INVALID_INPUT", "Reference tab requires target");
      }
      resolveReadTarget(workspace, params.target, now);
    } else if (params.clauses !== undefined) {
      compileQueryClauses(workspace, params.clauses, now);
    }
    return {
      dryRun: true,
      method: "tag.tab.add",
      mutating: true,
      wouldApply: true,
      target: tagId,
      summary: `Would add ${params.kind} tab to supertag ${tagId}.`,
    };
  },
  "tag.tab.remove": ({ workspace }, params) => {
    const tagId = resolveSupertagTarget(workspace, params.tag);
    const tabs = readTagTabs(workspace, tagId);
    const found = tabs.some(
      (t) => t.id === params.tab.trim() || t.name.toLowerCase() === params.tab.trim().toLowerCase(),
    );
    if (!found) {
      throw new LodeAppError("NOT_FOUND", `Homepage tab "${params.tab}" not found on supertag ${tagId}`);
    }
    return {
      dryRun: true,
      method: "tag.tab.remove",
      mutating: true,
      wouldApply: true,
      target: tagId,
      summary: `Would remove homepage tab "${params.tab}" from supertag ${tagId}.`,
    };
  },
  "tag.tab.reorder": ({ workspace }, params) => {
    if (!Number.isInteger(params.position) || params.position < 0) {
      throw new LodeAppError("INVALID_INPUT", "Position must be a non-negative integer");
    }
    const tagId = resolveSupertagTarget(workspace, params.tag);
    return {
      dryRun: true,
      method: "tag.tab.reorder",
      mutating: true,
      wouldApply: true,
      target: tagId,
      summary: `Would move homepage tab "${params.tab}" on supertag ${tagId} to position ${params.position}.`,
    };
  },
};
