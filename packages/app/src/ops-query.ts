// Purpose: Compiles QueryClauseInput trees and defines plan+commit App API operations for LiveSearch queries.

import {
  appendSearchClause,
  convertToSearch,
  createWithText,
  isSearchClauseList,
  setSearchExpression,
  setViewType,
  type NodeId,
  type SearchClauseSpec,
  type SearchFieldMatchSpec,
  type SearchTargetSpec,
  type Workspace,
} from "@lode/core";
import { APP_VIEW_TYPES, LodeAppError, type QueryClauseInput } from "./contract.ts";
import { readOp, writeOp } from "./op-types.ts";
import { formatParentPlan, validatePosition } from "./ops-outline.ts";
import { normalizeLimit, parseOffsetCursor, readNodeSummary } from "./reads.ts";
import { assertEnumValue, resolveFieldOptionRef, resolveFieldTarget, resolveSupertagTarget } from "./resolve.ts";
import { planWriteParent, resolvePlannedParent, resolveReadTarget, type ParentPlan } from "./target.ts";

function resolveSearchTarget(workspace: Workspace, raw: string, now?: Date): SearchTargetSpec {
  const trimmed = raw.trim();
  return trimmed === "parent" || trimmed === "grandparent" ? trimmed : resolveReadTarget(workspace, trimmed, now);
}

/** Compiles name-or-ID QueryClauseInput entries into strict Core SearchClauseSpec entries. */
export function compileQueryClauses(
  workspace: Workspace,
  inputs: readonly QueryClauseInput[],
  now?: Date,
): SearchClauseSpec[] {
  if (!isSearchClauseList(inputs)) {
    throw new LodeAppError(
      "INVALID_INPUT",
      "Invalid query expression. Check clause types, field matches, and non-empty logical groups.",
    );
  }
  function compile(clause: QueryClauseInput): SearchClauseSpec {
    switch (clause.type) {
      case "supertag":
        return { type: "supertag", tag: resolveSupertagTarget(workspace, clause.tag) };
      case "hasField":
        return { type: "hasField", field: resolveFieldTarget(workspace, clause.field) };
      case "field": {
        const fieldId = resolveFieldTarget(workspace, clause.field);
        let match: SearchFieldMatchSpec;
        if (clause.match.kind === "equals") {
          const trimmed = clause.match.value.trim();
          const value: SearchTargetSpec =
            trimmed === "parent" || trimmed === "grandparent"
              ? trimmed
              : resolveFieldOptionRef(workspace, fieldId, trimmed, { mode: "target", now })!;
          match = { kind: "equals", value };
        } else if (clause.match.kind === "text") {
          const matchedOpt = resolveFieldOptionRef(workspace, fieldId, clause.match.value, { mode: "optional" });
          match =
            matchedOpt !== undefined
              ? { kind: "equals", value: matchedOpt }
              : { kind: "text", value: clause.match.value };
        } else {
          match = clause.match;
        }
        return { type: "field", field: fieldId, match };
      }
      case "childOf":
        return { type: "childOf", parent: resolveSearchTarget(workspace, clause.parent, now) };
      case "ownedBy":
        return { type: "ownedBy", owner: resolveSearchTarget(workspace, clause.owner, now) };
      case "linksTo":
        return { type: "linksTo", target: resolveSearchTarget(workspace, clause.target, now) };
      case "done":
        return { type: "done", done: clause.done };
      case "todo":
        return { type: "todo" };
      case "text":
        return { type: "text", text: clause.text };
      case "lt":
        return { type: "lt", field: resolveFieldTarget(workspace, clause.field), value: clause.value };
      case "gt":
        return { type: "gt", field: resolveFieldTarget(workspace, clause.field), value: clause.value };
      case "and":
        return { type: "and", clauses: clause.clauses.map(compile) };
      case "or":
        return { type: "or", clauses: clause.clauses.map(compile) };
      case "not":
        return { type: "not", clause: compile(clause.clause) };
    }
  }
  return inputs.map(compile);
}

export const QUERY_OPS = {
  "query.run": readOp<"query.run">(({ workspace, now }, params) => {
    const targetId = resolveReadTarget(workspace, params.target, now);
    const live = workspace.readLiveSearch(targetId);
    if (live === undefined) {
      throw new LodeAppError("INVALID_INPUT", `Node ${targetId} is not a live search node`);
    }
    const offset = parseOffsetCursor(params.cursor);
    const limit = normalizeLimit(params.limit, 50);
    const total = live.matches.length;
    const page = live.matches.slice(offset, offset + limit);
    const nextOffset = offset + page.length;
    return {
      searchNode: readNodeSummary(workspace, targetId),
      expression: workspace.describeSearchExpression(targetId),
      matches: page.map((match) => readNodeSummary(workspace, match.node)),
      total,
      ...(nextOffset < total ? { nextCursor: String(nextOffset) } : {}),
    };
  }),

  "query.eval": readOp<"query.eval">(({ workspace, now }, params) => {
    const compiled = compileQueryClauses(workspace, params.clauses, now);
    if (compiled.length === 0) {
      throw new LodeAppError("INVALID_INPUT", "Query evaluation requires at least one clause");
    }
    const context = params.context !== undefined ? resolveReadTarget(workspace, params.context, now) : undefined;
    const allMatches = workspace.evaluateSearchClauses(compiled, context !== undefined ? { context } : undefined);
    const offset = parseOffsetCursor(params.cursor);
    const limit = normalizeLimit(params.limit, 50);
    const total = allMatches.length;
    const page = allMatches.slice(offset, offset + limit);
    const nextOffset = offset + page.length;
    return {
      matches: page.map((match) => readNodeSummary(workspace, match.node)),
      total,
      ...(nextOffset < total ? { nextCursor: String(nextOffset) } : {}),
    };
  }),

  "query.create": writeOp<"query.create", { name: string; parentPlan: ParentPlan; compiled: SearchClauseSpec[] }>(
    ({ workspace, now }, params) => {
      const name = params.name.trim();
      if (name === "") {
        throw new LodeAppError("INVALID_INPUT", "Live search name must not be empty");
      }
      if (params.viewType !== undefined) {
        assertEnumValue(APP_VIEW_TYPES, params.viewType, "viewType");
      }
      validatePosition(params.position);
      const parentPlan = planWriteParent(workspace, params.to ?? "home", now);
      const compiled = compileQueryClauses(workspace, params.clauses, now);
      const parent = formatParentPlan(parentPlan);
      return {
        preview: { wouldApply: true, parent, summary: `Would create live search "${name}" under ${parent}.` },
        plan: { name, parentPlan, compiled },
      };
    },
    ({ workspace, origin, now }, { name, parentPlan, compiled }, params) => {
      const { parent, searchId } = workspace.executeWithOrigin(origin, (scope) => {
        const parentId = resolvePlannedParent(scope, parentPlan, now);
        const created = createWithText(scope, parentId, [{ insert: name }], params.position);
        if (created === undefined) {
          throw new LodeAppError("FORBIDDEN", `Cannot create live search under ${parentId}`);
        }
        const converted = convertToSearch(scope, { parent: parentId, node: created }, compiled);
        if (converted === undefined) {
          throw new LodeAppError("FORBIDDEN", `Could not initialize live search "${name}"`);
        }
        if (params.viewType !== undefined) {
          setViewType(scope, converted, params.viewType);
        }
        return { parent: parentId, searchId: converted };
      });
      return {
        parent,
        searchNode: readNodeSummary(workspace, searchId),
        expression: workspace.describeSearchExpression(searchId),
      };
    },
  ),

  "query.edit": writeOp<"query.edit", { targetId: NodeId; compiled: SearchClauseSpec[] }>(
    ({ workspace, now }, params) => {
      const targetId = resolveReadTarget(workspace, params.target, now);
      if (workspace.readLiveSearch(targetId) === undefined) {
        throw new LodeAppError("INVALID_INPUT", `Node ${targetId} is not a live search node`);
      }
      const compiled = compileQueryClauses(workspace, params.clauses, now);
      return {
        preview: {
          wouldApply: !params.append || compiled.length > 0,
          target: targetId,
          summary: `Would ${params.append ? "append clauses to" : "replace clauses on"} live search ${targetId}.`,
        },
        plan: { targetId, compiled },
      };
    },
    ({ workspace, origin }, { targetId, compiled }, params) => {
      const changed = workspace.executeWithOrigin(origin, (scope) => {
        if (params.append) {
          for (const clause of compiled) {
            if (appendSearchClause(scope, targetId, clause) === undefined) {
              throw new LodeAppError("FORBIDDEN", `Could not append search clauses to ${targetId}`);
            }
          }
          return compiled.length > 0;
        }
        return setSearchExpression(scope, targetId, compiled);
      });
      return {
        searchNode: readNodeSummary(workspace, targetId),
        expression: workspace.describeSearchExpression(targetId),
        changed,
      };
    },
  ),
};
