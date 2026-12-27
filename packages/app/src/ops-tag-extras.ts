// Purpose: Defines plan+commit App API operations for Supertag done-state mappings and homepage tabs.

import {
  addSupertagNoteTab,
  addSupertagReferenceTab,
  addSupertagSearchTab,
  clearDoneStateMapping,
  removeSupertagTab,
  reorderSupertagTab,
  setDoneStateMapping,
  type DoneMappingRule,
  type NodeId,
  type SearchClauseSpec,
  type Workspace,
} from "@lode/core";
import { APP_VIEW_TYPES, LodeAppError, type DoneMappingRuleInput } from "./contract.ts";
import { readOp, writeOp } from "./op-types.ts";
import { compileQueryClauses } from "./ops-query.ts";
import { plainName } from "./reads.ts";
import {
  assertEnumValue,
  resolveFieldOptionRef,
  resolveFieldTarget,
  resolveSupertagTarget,
  resolveTagTabId,
} from "./resolve.ts";
import { listTagTabsUseCase, readTagDetail, readTagTabs } from "./schema-reads.ts";
import { resolveReadTarget } from "./target.ts";

const TAB_KINDS = ["search", "note", "reference"] as const;
const DONE_MAPPING_ACTIONS = ["setValues", "clear"] as const;

function resolveDoneMappingRules(
  workspace: Workspace,
  tagId: NodeId,
  rules: readonly DoneMappingRuleInput[] | undefined,
): DoneMappingRule[] {
  if (rules === undefined || rules.length === 0) {
    return [];
  }
  const tagName = plainName(workspace.readNodeHeader(tagId).name);
  return rules.map((rule): DoneMappingRule => {
    const action = assertEnumValue(DONE_MAPPING_ACTIONS, rule.action, "done mapping action");
    const fieldId = resolveFieldTarget(workspace, rule.field, tagName || tagId);
    if (action === "clear") {
      return { field: fieldId, action: "clear" };
    }
    const values = (rule as Extract<DoneMappingRuleInput, { action: "setValues" }>).values.map((rawVal) =>
      resolveFieldOptionRef(workspace, fieldId, rawVal, { mode: "strict" })!,
    );
    return { field: fieldId, action: "setValues", values };
  });
}

export const TAG_EXTRA_OPS = {
  "tag.doneMapping.set": writeOp<
    "tag.doneMapping.set",
    { tagId: NodeId; checked: DoneMappingRule[]; unchecked: DoneMappingRule[] }
  >(
    ({ workspace }, params) => {
      const tagId = resolveSupertagTarget(workspace, params.tag);
      const checked = resolveDoneMappingRules(workspace, tagId, params.checked);
      const unchecked = resolveDoneMappingRules(workspace, tagId, params.unchecked);
      return {
        preview: { wouldApply: true, target: tagId, summary: `Would update done-state mapping on supertag ${tagId}.` },
        plan: { tagId, checked, unchecked },
      };
    },
    ({ workspace, origin }, { tagId, checked, unchecked }) => {
      const changed = workspace.executeWithOrigin(origin, (scope) =>
        setDoneStateMapping(scope, tagId, { checked, unchecked }),
      );
      return { tag: readTagDetail(workspace, tagId), changed };
    },
  ),

  "tag.doneMapping.clear": writeOp<"tag.doneMapping.clear", { tagId: NodeId }>(
    ({ workspace }, params) => {
      const tagId = resolveSupertagTarget(workspace, params.tag);
      return {
        preview: { wouldApply: true, target: tagId, summary: `Would clear done-state mapping on supertag ${tagId}.` },
        plan: { tagId },
      };
    },
    ({ workspace, origin }, { tagId }) => {
      const changed = workspace.executeWithOrigin(origin, (scope) => clearDoneStateMapping(scope, tagId));
      return { tag: readTagDetail(workspace, tagId), changed };
    },
  ),

  "tag.tab.list": readOp<"tag.tab.list">(({ workspace }, params) => listTagTabsUseCase(workspace, params)),

  "tag.tab.add": writeOp<"tag.tab.add", { tagId: NodeId; targetId?: NodeId; compiledClauses?: SearchClauseSpec[] }>(
    ({ workspace, now }, params) => {
      const kind = assertEnumValue(TAB_KINDS, params.kind, "tab kind");
      if (params.viewType !== undefined) {
        assertEnumValue(APP_VIEW_TYPES, params.viewType, "viewType");
      }
      const tagId = resolveSupertagTarget(workspace, params.tag);
      let targetId: NodeId | undefined;
      let compiledClauses: SearchClauseSpec[] | undefined;
      if (kind === "reference") {
        if (params.target === undefined || params.target.trim() === "") {
          throw new LodeAppError("INVALID_INPUT", "Reference tab requires target");
        }
        targetId = resolveReadTarget(workspace, params.target, now);
      } else if (params.clauses !== undefined) {
        compiledClauses = compileQueryClauses(workspace, params.clauses, now);
      }
      return {
        preview: { wouldApply: true, target: tagId, summary: `Would add ${kind} tab to supertag ${tagId}.` },
        plan: { tagId, targetId, compiledClauses },
      };
    },
    ({ workspace, origin }, { tagId, targetId, compiledClauses }, params) => {
      const tagRef = { id: tagId, name: plainName(workspace.readNodeHeader(tagId).name) };
      if (params.kind === "reference") {
        const added = workspace.executeWithOrigin(origin, (scope) => addSupertagReferenceTab(scope, tagId, targetId!));
        if (!added) {
          throw new LodeAppError("CONFLICT", `Could not add reference tab ${targetId!} to supertag ${tagId}`);
        }
        const tab = readTagTabs(workspace, tagId).find((item) => item.id === targetId);
        if (tab === undefined) {
          throw new LodeAppError("INTERNAL", "Reference tab was added but could not be read back");
        }
        return { tag: tagRef, tab };
      }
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
    },
  ),

  "tag.tab.remove": writeOp<"tag.tab.remove", { tagId: NodeId; tabId: NodeId }>(
    ({ workspace }, params) => {
      const tagId = resolveSupertagTarget(workspace, params.tag);
      const tabId = resolveTagTabId(workspace, tagId, params.tab);
      return {
        preview: {
          wouldApply: true,
          target: tagId,
          summary: `Would remove homepage tab "${params.tab}" from supertag ${tagId}.`,
        },
        plan: { tagId, tabId },
      };
    },
    ({ workspace, origin }, { tagId, tabId }) => {
      const removed = workspace.executeWithOrigin(origin, (scope) => removeSupertagTab(scope, tagId, tabId));
      return { tag: { id: tagId, name: plainName(workspace.readNodeHeader(tagId).name) }, tabId, removed };
    },
  ),

  "tag.tab.reorder": writeOp<"tag.tab.reorder", { tagId: NodeId; tabId: NodeId }>(
    ({ workspace }, params) => {
      if (!Number.isInteger(params.position) || params.position < 0) {
        throw new LodeAppError("INVALID_INPUT", "Position must be a non-negative integer");
      }
      const tagId = resolveSupertagTarget(workspace, params.tag);
      const tabId = resolveTagTabId(workspace, tagId, params.tab);
      return {
        preview: {
          wouldApply: true,
          target: tagId,
          summary: `Would move homepage tab "${params.tab}" on supertag ${tagId} to position ${params.position}.`,
        },
        plan: { tagId, tabId },
      };
    },
    ({ workspace, origin }, { tagId, tabId }, params) => {
      const changed = workspace.executeWithOrigin(origin, (scope) =>
        reorderSupertagTab(scope, tagId, tabId, params.position),
      );
      return {
        tag: { id: tagId, name: plainName(workspace.readNodeHeader(tagId).name) },
        tabs: readTagTabs(workspace, tagId),
        changed,
      };
    },
  ),
};
