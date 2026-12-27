// Purpose: Implements Supertag done-state mapping and homepage tab @lode/app mutations.

import {
  addSupertagNoteTab,
  addSupertagReferenceTab,
  addSupertagSearchTab,
  clearDoneStateMapping,
  removeSupertagTab,
  reorderSupertagTab,
  setDoneStateMapping,
  type CommandOrigin,
  type DoneMappingRule,
  type NodeId,
  type Workspace,
} from "@lode/core";
import {
  LodeAppError,
  type DoneMappingRuleInput,
  type TagDoneMappingClearParams,
  type TagDoneMappingResult,
  type TagDoneMappingSetParams,
  type TagTabAddParams,
  type TagTabAddResult,
  type TagTabRemoveParams,
  type TagTabRemoveResult,
  type TagTabReorderParams,
  type TagTabReorderResult,
} from "./contract.ts";
import { compileQueryClauses } from "./query-ops.ts";
import { plainName } from "./reads.ts";
import { readTagDetail, readTagTabs } from "./schema-reads.ts";
import { resolveFieldTarget, resolveReadTarget, resolveSupertagTarget } from "./target.ts";

function resolveDoneMappingRuleInputs(
  workspace: Workspace,
  tagId: NodeId,
  rules: readonly DoneMappingRuleInput[] | undefined,
): DoneMappingRule[] {
  if (rules === undefined || rules.length === 0) {
    return [];
  }
  const tagName = plainName(workspace.readNodeHeader(tagId).name);
  return rules.map((rule): DoneMappingRule => {
    const fieldId = resolveFieldTarget(workspace, rule.field, tagName || tagId);
    if (rule.action === "clear") {
      return { field: fieldId, action: "clear" };
    }
    const config = workspace.readFieldConfig(fieldId);
    const options = workspace.readFieldOptions(fieldId).map((id) => ({
      id,
      name: plainName(workspace.readNodeHeader(id).name),
    }));
    const values = rule.values.map((rawVal): NodeId => {
      const trimmed = rawVal.trim();
      if (config.dataType === "checkbox") {
        const lower = trimmed.toLowerCase();
        if (["true", "yes", "1", "on", "checked"].includes(lower)) {
          return workspace.system.yes;
        }
        if (["false", "no", "0", "off", "unchecked"].includes(lower)) {
          return workspace.system.no;
        }
      }
      const exactOpt = options.find((opt) => opt.id === trimmed);
      if (exactOpt !== undefined) {
        return exactOpt.id;
      }
      const byName = options.filter((opt) => opt.name.toLowerCase() === trimmed.toLowerCase());
      if (byName.length === 1) {
        return byName[0]!.id;
      }
      if (byName.length > 1) {
        throw new LodeAppError("CONFLICT", `Ambiguous option "${trimmed}" on field "${rule.field}"`, {
          candidates: byName,
        });
      }
      if (workspace.canNavigateTo(trimmed as NodeId)) {
        return trimmed as NodeId;
      }
      throw new LodeAppError("NOT_FOUND", `Option or node value "${trimmed}" not found for field "${rule.field}"`, {
        hint: 'Add options with "lode field option add" or pass an existing option NodeId.',
      });
    });
    return { field: fieldId, action: "setValues", values };
  });
}

function resolveTabId(workspace: Workspace, tagId: NodeId, tabSpec: string): NodeId {
  const trimmed = tabSpec.trim();
  const tabs = readTagTabs(workspace, tagId);
  const exact = tabs.find((tab) => tab.id === trimmed);
  if (exact !== undefined) {
    return exact.id;
  }
  const byName = tabs.filter((tab) => tab.name.toLowerCase() === trimmed.toLowerCase());
  if (byName.length === 1) {
    return byName[0]!.id;
  }
  if (byName.length > 1) {
    throw new LodeAppError("CONFLICT", `Ambiguous homepage tab "${trimmed}"`, {
      candidates: byName.map((tab) => ({ id: tab.id, name: tab.name })),
    });
  }
  throw new LodeAppError("NOT_FOUND", `Homepage tab "${trimmed}" not found on supertag ${tagId}`);
}

export function tagDoneMappingSetUseCase(
  workspace: Workspace,
  params: TagDoneMappingSetParams,
  origin: CommandOrigin,
): TagDoneMappingResult {
  const tagId = resolveSupertagTarget(workspace, params.tag);
  const checked = resolveDoneMappingRuleInputs(workspace, tagId, params.checked);
  const unchecked = resolveDoneMappingRuleInputs(workspace, tagId, params.unchecked);
  const changed = workspace.executeWithOrigin(origin, (scope) =>
    setDoneStateMapping(scope, tagId, { checked, unchecked }),
  );
  return { tag: readTagDetail(workspace, tagId), changed };
}

export function tagDoneMappingClearUseCase(
  workspace: Workspace,
  params: TagDoneMappingClearParams,
  origin: CommandOrigin,
): TagDoneMappingResult {
  const tagId = resolveSupertagTarget(workspace, params.tag);
  const changed = workspace.executeWithOrigin(origin, (scope) => clearDoneStateMapping(scope, tagId));
  return { tag: readTagDetail(workspace, tagId), changed };
}

export function tagTabAddUseCase(
  workspace: Workspace,
  params: TagTabAddParams,
  origin: CommandOrigin,
  now?: Date,
): TagTabAddResult {
  const tagId = resolveSupertagTarget(workspace, params.tag);
  const tagRef = { id: tagId, name: plainName(workspace.readNodeHeader(tagId).name) };
  if (params.kind === "reference") {
    if (params.target === undefined || params.target.trim() === "") {
      throw new LodeAppError("INVALID_INPUT", "Reference tab requires target");
    }
    const targetId = resolveReadTarget(workspace, params.target, now);
    const added = workspace.executeWithOrigin(origin, (scope) => addSupertagReferenceTab(scope, tagId, targetId));
    if (!added) {
      throw new LodeAppError("CONFLICT", `Could not add reference tab ${targetId} to supertag ${tagId}`);
    }
    const tab = readTagTabs(workspace, tagId).find((item) => item.id === targetId);
    if (tab === undefined) {
      throw new LodeAppError("INTERNAL", "Reference tab was added but could not be read back");
    }
    return { tag: tagRef, tab };
  }
  const compiledClauses =
    params.clauses !== undefined ? compileQueryClauses(workspace, params.clauses, now) : undefined;
  const tabId = workspace.executeWithOrigin(origin, (scope) =>
    params.kind === "note"
      ? addSupertagNoteTab(scope, tagId, params.name ?? "")
      : addSupertagSearchTab(scope, tagId, {
          ...(params.name !== undefined ? { name: params.name } : {}),
          ...(compiledClauses !== undefined ? { clauses: compiledClauses } : {}),
          ...(params.viewType !== undefined ? { viewType: params.viewType } : {}),
        }),
  );
  if (tabId === undefined) {
    throw new LodeAppError("FORBIDDEN", `Could not add ${params.kind} tab to supertag ${tagId}`);
  }
  const tab = readTagTabs(workspace, tagId).find((item) => item.id === tabId);
  if (tab === undefined) {
    throw new LodeAppError("INTERNAL", "Homepage tab was added but could not be read back");
  }
  return { tag: tagRef, tab };
}

export function tagTabRemoveUseCase(
  workspace: Workspace,
  params: TagTabRemoveParams,
  origin: CommandOrigin,
): TagTabRemoveResult {
  const tagId = resolveSupertagTarget(workspace, params.tag);
  const tabId = resolveTabId(workspace, tagId, params.tab);
  const removed = workspace.executeWithOrigin(origin, (scope) => removeSupertagTab(scope, tagId, tabId));
  return { tag: { id: tagId, name: plainName(workspace.readNodeHeader(tagId).name) }, tabId, removed };
}

export function tagTabReorderUseCase(
  workspace: Workspace,
  params: TagTabReorderParams,
  origin: CommandOrigin,
): TagTabReorderResult {
  if (!Number.isInteger(params.position) || params.position < 0) {
    throw new LodeAppError("INVALID_INPUT", "Position must be a non-negative integer");
  }
  const tagId = resolveSupertagTarget(workspace, params.tag);
  const tabId = resolveTabId(workspace, tagId, params.tab);
  const changed = workspace.executeWithOrigin(origin, (scope) =>
    reorderSupertagTab(scope, tagId, tabId, params.position),
  );
  return {
    tag: { id: tagId, name: plainName(workspace.readNodeHeader(tagId).name) },
    tabs: readTagTabs(workspace, tagId),
    changed,
  };
}
