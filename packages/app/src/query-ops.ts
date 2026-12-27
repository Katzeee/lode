// Purpose: Compiles user-friendly QueryClauseInput trees and implements query.run, query.eval, query.create, and query.edit.

import {
  appendSearchClause,
  convertToSearch,
  createWithText,
  setSearchExpression,
  setViewType,
  type CommandOrigin,
  type NodeId,
  type SearchClauseSpec,
  type SearchFieldMatchSpec,
  type SearchTargetSpec,
  type Workspace,
} from "@lode/core";
import {
  LodeAppError,
  type QueryClauseInput,
  type QueryCreateParams,
  type QueryCreateResult,
  type QueryEditParams,
  type QueryEditResult,
  type QueryEvalParams,
  type QueryEvalResult,
  type QueryRunParams,
  type QueryRunResult,
} from "./contract.ts";
import { normalizeLimit, parseOffsetCursor, plainName, readNodeSummary } from "./reads.ts";
import {
  planWriteParent,
  resolveFieldTarget,
  resolvePlannedParent,
  resolveReadTarget,
  resolveSupertagTarget,
} from "./target.ts";

function resolveSearchTarget(workspace: Workspace, raw: string, now?: Date): SearchTargetSpec {
  const trimmed = raw.trim();
  return trimmed === "parent" || trimmed === "grandparent" ? trimmed : resolveReadTarget(workspace, trimmed, now);
}

function resolveFieldValueTarget(
  workspace: Workspace,
  fieldId: NodeId,
  rawValue: string,
  now?: Date,
): SearchTargetSpec {
  const trimmed = rawValue.trim();
  if (trimmed === "parent" || trimmed === "grandparent") {
    return trimmed;
  }
  const config = workspace.readFieldConfig(fieldId);
  if (config.dataType === "checkbox") {
    const lower = trimmed.toLowerCase();
    if (["true", "yes", "1", "on", "checked"].includes(lower)) {
      return workspace.system.yes;
    }
    if (["false", "no", "0", "off", "unchecked"].includes(lower)) {
      return workspace.system.no;
    }
  }
  const options = workspace.readFieldOptions(fieldId).map((id) => ({
    id,
    name: plainName(workspace.readNodeHeader(id).name),
  }));
  const exact = options.find((opt) => opt.id === trimmed);
  if (exact !== undefined) {
    return exact.id;
  }
  const byName = options.filter((opt) => opt.name.toLowerCase() === trimmed.toLowerCase());
  if (byName.length === 1) {
    return byName[0]!.id;
  }
  if (byName.length > 1) {
    throw new LodeAppError("CONFLICT", `Ambiguous option "${trimmed}" for field ${fieldId}`, { candidates: byName });
  }
  return resolveReadTarget(workspace, trimmed, now);
}

/** Compiles name-or-ID QueryClauseInput entries into strict Core SearchClauseSpec entries. */
export function compileQueryClauses(
  workspace: Workspace,
  inputs: readonly QueryClauseInput[],
  now?: Date,
): SearchClauseSpec[] {
  return inputs.map((clause): SearchClauseSpec => {
    switch (clause.type) {
      case "supertag":
        return { type: "supertag", tag: resolveSupertagTarget(workspace, clause.tag) };
      case "hasField":
        return { type: "hasField", field: resolveFieldTarget(workspace, clause.field) };
      case "field": {
        const fieldId = resolveFieldTarget(workspace, clause.field);
        let match: SearchFieldMatchSpec;
        if (clause.match.kind === "equals") {
          match = { kind: "equals", value: resolveFieldValueTarget(workspace, fieldId, clause.match.value, now) };
        } else if (clause.match.kind === "text") {
          // If the field has a matching option/checkbox value, compile to exact option match; else text literal.
          const trimmed = clause.match.value.trim();
          const config = workspace.readFieldConfig(fieldId);
          if (config.dataType === "checkbox") {
            const lower = trimmed.toLowerCase();
            if (["true", "yes", "1", "on", "checked"].includes(lower)) {
              match = { kind: "equals", value: workspace.system.yes };
            } else if (["false", "no", "0", "off", "unchecked"].includes(lower)) {
              match = { kind: "equals", value: workspace.system.no };
            } else {
              match = { kind: "text", value: clause.match.value };
            }
          } else {
            const options = workspace.readFieldOptions(fieldId).map((id) => ({
              id,
              name: plainName(workspace.readNodeHeader(id).name),
            }));
            const exact = options.find((opt) => opt.id === trimmed);
            const byName =
              exact !== undefined ? [exact] : options.filter((opt) => opt.name.toLowerCase() === trimmed.toLowerCase());
            if (byName.length > 1) {
              throw new LodeAppError("CONFLICT", `Ambiguous option "${trimmed}" for field "${clause.field}"`, {
                candidates: byName,
              });
            }
            match =
              byName.length === 1
                ? { kind: "equals", value: byName[0]!.id }
                : { kind: "text", value: clause.match.value };
          }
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
        return { type: "and", clauses: compileQueryClauses(workspace, clause.clauses, now) };
      case "or":
        return { type: "or", clauses: compileQueryClauses(workspace, clause.clauses, now) };
      case "not":
        return { type: "not", clause: compileQueryClauses(workspace, [clause.clause], now)[0]! };
    }
  });
}

export function queryRunUseCase(workspace: Workspace, params: QueryRunParams, now?: Date): QueryRunResult {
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
}

export function queryEvalUseCase(workspace: Workspace, params: QueryEvalParams, now?: Date): QueryEvalResult {
  if (params.clauses.length === 0) {
    throw new LodeAppError("INVALID_INPUT", "Query evaluation requires at least one clause");
  }
  const compiled = compileQueryClauses(workspace, params.clauses, now);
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
}

export function queryCreateUseCase(
  workspace: Workspace,
  params: QueryCreateParams,
  origin: CommandOrigin,
  now?: Date,
): QueryCreateResult {
  const name = params.name.trim();
  if (name === "") {
    throw new LodeAppError("INVALID_INPUT", "Live search name must not be empty");
  }
  if (params.position !== undefined && (!Number.isInteger(params.position) || params.position < 0)) {
    throw new LodeAppError("INVALID_INPUT", "Position must be a non-negative integer");
  }
  const parentPlan = planWriteParent(workspace, params.to ?? "home", now);
  const compiled = compileQueryClauses(workspace, params.clauses, now);
  const { parent, searchId } = workspace.executeWithOrigin(origin, (scope) => {
    const parentId = resolvePlannedParent(scope, parentPlan);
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
}

export function queryEditUseCase(
  workspace: Workspace,
  params: QueryEditParams,
  origin: CommandOrigin,
  now?: Date,
): QueryEditResult {
  const targetId = resolveReadTarget(workspace, params.target, now);
  if (workspace.readLiveSearch(targetId) === undefined) {
    throw new LodeAppError("INVALID_INPUT", `Node ${targetId} is not a live search node`);
  }
  const compiled = compileQueryClauses(workspace, params.clauses, now);
  const changed = workspace.executeWithOrigin(origin, (scope) => {
    if (params.append) {
      let any = false;
      for (const clause of compiled) {
        if (appendSearchClause(scope, targetId, clause) !== undefined) {
          any = true;
        }
      }
      return any;
    }
    return setSearchExpression(scope, targetId, compiled);
  });
  return {
    searchNode: readNodeSummary(workspace, targetId),
    expression: workspace.describeSearchExpression(targetId),
    changed,
  };
}
