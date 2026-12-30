// Purpose: Defines plan+commit App API operations for workspace settings (timezone, journal default tags, and move targets).

import {
  addJournalDefaultTag,
  addMoveTarget,
  createAndAddJournalDefaultTag,
  effectiveWorkspaceTimezone,
  normalizeIanaTimezone,
  removeJournalDefaultTag,
  removeMoveTarget,
  sameTimezoneSetting,
  setWorkspaceTimezone,
  type JournalGranularity,
  type NodeId,
  type Workspace,
  type WorkspaceTimezoneSetting,
} from "@lode/core";
import { APP_JOURNAL_GRANULARITIES, LodeAppError, type SettingsGetResult, type TagRef } from "./contract.ts";
import { readOp, writeOp } from "./op-types.ts";
import { plainName, readNodeSummary } from "./reads.ts";
import { assertEnumValue, resolveSupertagTarget } from "./resolve.ts";
import { resolveReadTarget } from "./target.ts";

function tagRefFor(workspace: Workspace, id: NodeId): TagRef {
  return { id, name: plainName(workspace.readNodeHeader(id).name) };
}

function readJournalDefaultsMap(workspace: Workspace): SettingsGetResult["journalDefaults"] {
  const all = workspace.readAllJournalDefaultTags();
  const tagsFor = (granularity: JournalGranularity) => all[granularity].map((id) => tagRefFor(workspace, id));
  return {
    day: tagsFor("day"),
    week: tagsFor("week"),
    month: tagsFor("month"),
    year: tagsFor("year"),
  };
}

function readMoveTargetSummaries(workspace: Workspace) {
  return workspace.readMoveTargets().map((id) => readNodeSummary(workspace, id));
}

function tryResolveExistingSupertag(workspace: Workspace, raw: string): NodeId | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") {
    throw new LodeAppError("INVALID_INPUT", "Supertag reference must not be empty");
  }
  try {
    return resolveSupertagTarget(workspace, trimmed);
  } catch (error) {
    if (error instanceof LodeAppError && error.code === "NOT_FOUND") {
      return undefined;
    }
    throw error;
  }
}

export const SETTINGS_OPS = {
  "settings.get": readOp<"settings.get">(({ workspace }) => {
    const timezone = workspace.readWorkspaceTimezone();
    return {
      timezone,
      effectiveTimezone: effectiveWorkspaceTimezone(timezone),
      journalDefaults: readJournalDefaultsMap(workspace),
      moveTargets: readMoveTargetSummaries(workspace),
    };
  }),

  "settings.timezone.set": writeOp<"settings.timezone.set", { setting: WorkspaceTimezoneSetting }>(
    ({ workspace }, params) => {
      const mode = assertEnumValue(["auto", "manual"] as const, params.mode, "mode");
      let setting: WorkspaceTimezoneSetting;
      if (mode === "auto") {
        setting = { mode: "auto" };
      } else {
        const canonical = params.timezone !== undefined ? normalizeIanaTimezone(params.timezone) : undefined;
        if (canonical === undefined) {
          throw new LodeAppError("INVALID_INPUT", `Invalid IANA timezone "${String(params.timezone ?? "")}".`, {
            hint: 'Provide a valid IANA timezone such as "Asia/Shanghai", "America/New_York", or "UTC".',
          });
        }
        setting = { mode: "manual", timezone: canonical };
      }
      const current = workspace.readWorkspaceTimezone();
      const unchanged = sameTimezoneSetting(current, setting);
      const label = setting.mode === "auto" ? "auto (system)" : setting.timezone;
      return {
        preview: {
          wouldApply: !unchanged,
          summary: unchanged ? `Workspace timezone is already ${label}.` : `Would set workspace timezone to ${label}.`,
        },
        plan: { setting },
      };
    },
    ({ workspace, origin }, { setting }) => {
      workspace.executeWithOrigin(origin, setWorkspaceTimezone, setting);
      const next = workspace.readWorkspaceTimezone();
      return { timezone: next, effectiveTimezone: effectiveWorkspaceTimezone(next) };
    },
  ),

  "settings.journal.add": writeOp<
    "settings.journal.add",
    { granularity: JournalGranularity; existingId?: NodeId; createName?: string }
  >(
    ({ workspace }, params) => {
      const granularity = assertEnumValue(APP_JOURNAL_GRANULARITIES, params.granularity, "granularity");
      const rawTag = params.tag.trim();
      const existingId = tryResolveExistingSupertag(workspace, rawTag);
      if (existingId === undefined) {
        const cleanName = rawTag.replace(/^#/u, "").trim();
        if (!params.createTag || cleanName === "") {
          throw new LodeAppError("NOT_FOUND", `Supertag not found: ${params.tag}`, {
            hint: "Pass an existing #Supertag name/ID, or pass createTag=true (--create-tag) to create it.",
          });
        }
        return {
          preview: {
            wouldApply: true,
            summary: `Would create #${cleanName} and bind it as a default ${granularity} journal tag.`,
          },
          plan: { granularity, createName: cleanName },
        };
      }
      const alreadyBound = workspace.readJournalDefaultTags(granularity).includes(existingId);
      const label = plainName(workspace.readNodeHeader(existingId).name) || existingId;
      return {
        preview: {
          wouldApply: !alreadyBound,
          target: existingId,
          summary: alreadyBound
            ? `#${label} is already bound as a default ${granularity} journal tag.`
            : `Would bind #${label} as a default ${granularity} journal tag.`,
        },
        plan: { granularity, existingId },
      };
    },
    ({ workspace, origin }, { granularity, existingId, createName }) => {
      workspace.executeWithOrigin(origin, (scope) => {
        if (existingId !== undefined) {
          addJournalDefaultTag(scope, granularity, existingId);
        } else {
          createAndAddJournalDefaultTag(scope, granularity, createName!);
        }
      });
      return {
        granularity,
        tags: workspace.readJournalDefaultTags(granularity).map((id) => tagRefFor(workspace, id)),
      };
    },
  ),

  "settings.journal.remove": writeOp<"settings.journal.remove", { granularity: JournalGranularity; tagId: NodeId }>(
    ({ workspace }, params) => {
      const granularity = assertEnumValue(APP_JOURNAL_GRANULARITIES, params.granularity, "granularity");
      const trimmed = params.tag.trim();
      const tagId = workspace.isJournalDefaultTagBound(granularity, trimmed as NodeId)
        ? (trimmed as NodeId)
        : resolveSupertagTarget(workspace, params.tag);
      const bound = workspace.isJournalDefaultTagBound(granularity, tagId);
      const label = workspace.canNavigateTo(tagId) ? plainName(workspace.readNodeHeader(tagId).name) || tagId : tagId;
      return {
        preview: {
          wouldApply: bound,
          target: tagId,
          summary: bound
            ? `Would remove #${label} from default ${granularity} journal tags.`
            : `#${label} is not bound as a default ${granularity} journal tag.`,
        },
        plan: { granularity, tagId },
      };
    },
    ({ workspace, origin }, { granularity, tagId }) => {
      workspace.executeWithOrigin(origin, removeJournalDefaultTag, granularity, tagId);
      return {
        granularity,
        tags: workspace.readJournalDefaultTags(granularity).map((id) => tagRefFor(workspace, id)),
      };
    },
  ),

  "settings.moveTargets.add": writeOp<"settings.moveTargets.add", { targetId: NodeId }>(
    ({ workspace, now }, params) => {
      const targetId = resolveReadTarget(workspace, params.target, now);
      if (!workspace.canBeMoveTarget(targetId)) {
        throw new LodeAppError("FORBIDDEN", `Node ${targetId} cannot be saved as a move target`, {
          hint: "Built-in containers (Home, Library, Schema, Trash), live searches, and tuples cannot be saved as move targets.",
        });
      }
      const already = workspace.isMoveTarget(targetId);
      return {
        preview: {
          wouldApply: !already,
          target: targetId,
          summary: already
            ? `Node ${targetId} is already in move targets.`
            : `Would add ${targetId} to workspace move targets.`,
        },
        plan: { targetId },
      };
    },
    ({ workspace, origin }, { targetId }) => {
      workspace.executeWithOrigin(origin, addMoveTarget, targetId);
      return { moveTargets: readMoveTargetSummaries(workspace) };
    },
  ),

  "settings.moveTargets.remove": writeOp<"settings.moveTargets.remove", { targetId: NodeId }>(
    ({ workspace, now }, params) => {
      const trimmed = params.target.trim();
      const targetId = workspace.isMoveTargetBound(trimmed as NodeId)
        ? (trimmed as NodeId)
        : resolveReadTarget(workspace, params.target, now);
      const present = workspace.isMoveTargetBound(targetId);
      return {
        preview: {
          wouldApply: present,
          target: targetId,
          summary: present
            ? `Would remove ${targetId} from workspace move targets.`
            : `Node ${targetId} is not in workspace move targets.`,
        },
        plan: { targetId },
      };
    },
    ({ workspace, origin }, { targetId }) => {
      workspace.executeWithOrigin(origin, removeMoveTarget, targetId);
      return { moveTargets: readMoveTargetSummaries(workspace) };
    },
  ),
};
