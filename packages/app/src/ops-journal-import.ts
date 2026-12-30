// Purpose: Defines plan+commit App API operations for done, move, remove, journal, import, and device history.

import {
  create,
  createWithText,
  deleteFromOwner,
  deleteOccurrence,
  findOrCreateJournalPart,
  move,
  moveAndLeaveReference,
  setDone,
  setShowCheckbox,
  toggleDone,
  type NodeId,
} from "@lode/core";
import { LodeAppError, type ImportNode, type TagRef } from "./contract.ts";
import type { PlannedInstance } from "./field-atoms.ts";
import { readPublishedCatalog } from "./field-write.ts";
import { readOp, writeOp } from "./op-types.ts";
import {
  executeNodeCreationTree,
  formatParentPlan,
  planNodeCreationTree,
  validatePosition,
  type PlannedNodeCreation,
} from "./ops-outline.ts";
import { buildTreeNode, normalizeDepth, readNodeSummary } from "./reads.ts";
import { assertEnumValue } from "./resolve.ts";
import {
  normalizeJournalDate,
  planWriteParent,
  resolvePlannedParent,
  resolveReadTarget,
  type ParentPlan,
} from "./target.ts";

const DONE_STATES = ["done", "open", "toggle"] as const;

function historyStepOp<M extends "history.undo" | "history.redo">(direction: "undo" | "redo") {
  return writeOp<M, undefined>(
    ({ workspace }) => {
      const wouldApply = direction === "undo" ? workspace.canUndo() : workspace.canRedo();
      const label = direction === "undo" ? "undo the latest interactive command" : "redo the latest undone command";
      return {
        preview: { wouldApply, summary: wouldApply ? `Would ${label}.` : `Nothing to ${direction}.` },
        plan: undefined,
      };
    },
    ({ workspace }) => ({
      changed: direction === "undo" ? workspace.undo() : workspace.redo(),
      canUndo: workspace.canUndo(),
      canRedo: workspace.canRedo(),
    }),
  );
}

export const JOURNAL_IMPORT_HISTORY_OPS = {
  done: writeOp<"done", { targetId: NodeId; mode: (typeof DONE_STATES)[number]; currentShowCheckbox: boolean }>(
    ({ workspace, now }, params) => {
      const targetId = resolveReadTarget(workspace, params.target, now);
      if (!workspace.canEditDoneState(targetId)) {
        throw new LodeAppError("FORBIDDEN", `Cannot change completion state on node ${targetId}`);
      }
      const mode = params.state !== undefined ? assertEnumValue(DONE_STATES, params.state, "state") : "done";
      const current = workspace.readDoneState(targetId);
      const nextDone = mode === "toggle" ? !current.isDone : mode === "done";
      const wouldApply = nextDone !== current.isDone || (nextDone && !current.showCheckbox);
      return {
        preview: {
          wouldApply,
          target: targetId,
          summary: wouldApply
            ? `Would mark ${targetId} as ${nextDone ? "done" : "open"}.`
            : `Node ${targetId} is already ${nextDone ? "done" : "open"}.`,
        },
        plan: { targetId, mode, currentShowCheckbox: current.showCheckbox },
      };
    },
    ({ workspace, origin }, { targetId, mode, currentShowCheckbox }) => {
      workspace.executeWithOrigin(origin, (scope) => {
        if (mode === "toggle") {
          if (!currentShowCheckbox) {
            setShowCheckbox(scope, targetId, true);
          }
          toggleDone(scope, targetId);
          return;
        }
        const wantDone = mode === "done";
        if (wantDone && !currentShowCheckbox) {
          setShowCheckbox(scope, targetId, true);
        }
        setDone(scope, targetId, wantDone);
      });
      return { node: readNodeSummary(workspace, targetId) };
    },
  ),

  move: writeOp<"move", { targetId: NodeId; fromId: NodeId; destinationPlan: ParentPlan }>(
    ({ workspace, now }, params) => {
      validatePosition(params.position);
      const targetId = resolveReadTarget(workspace, params.target, now);
      const fromId =
        params.from !== undefined
          ? resolveReadTarget(workspace, params.from, now)
          : workspace.readAncestors(targetId)[0];
      if (fromId === undefined) {
        throw new LodeAppError("CONFLICT", `Cannot determine current parent of node ${targetId}`);
      }
      const destinationPlan = planWriteParent(workspace, params.to, now);
      const leaveReference = params.leaveReference === true;
      const existingDest =
        destinationPlan.kind === "node" ? destinationPlan.id : workspace.findJournalPart(destinationPlan.date, "day");
      const allowed =
        existingDest !== undefined
          ? workspace.canMove(fromId, targetId, existingDest, { leaveReference })
          : workspace.canMoveOccurrence(fromId, targetId, { leaveReference });
      if (!allowed) {
        throw new LodeAppError(
          "FORBIDDEN",
          `Cannot move node ${targetId} from ${fromId} to ${formatParentPlan(destinationPlan)}`,
        );
      }
      const destination = formatParentPlan(destinationPlan);
      return {
        preview: {
          wouldApply: true,
          target: targetId,
          parent: destination,
          summary: params.leaveReference
            ? `Would move ${targetId} from ${fromId} to ${destination} and leave a reference.`
            : `Would move ${targetId} from ${fromId} to ${destination}.`,
        },
        plan: { targetId, fromId, destinationPlan },
      };
    },
    ({ workspace, origin }, { targetId, fromId, destinationPlan }, params) => {
      const toId = workspace.executeWithOrigin(origin, (scope) => {
        const destination = resolvePlannedParent(scope, destinationPlan);
        const moved = params.leaveReference
          ? moveAndLeaveReference(scope, { parent: fromId, node: targetId }, destination, params.position)
          : move(scope, { parent: fromId, node: targetId }, destination, params.position);
        if (!moved) {
          throw new LodeAppError("FORBIDDEN", `Cannot move node ${targetId} from ${fromId} to ${destination}`);
        }
        return destination;
      });
      return {
        node: readNodeSummary(workspace, targetId),
        from: fromId,
        to: toId,
        ...(params.leaveReference ? { leftReference: true } : {}),
      };
    },
  ),

  remove: writeOp<"remove", { targetId: NodeId; fromId: NodeId | undefined }>(
    ({ workspace, now }, params) => {
      const targetId = resolveReadTarget(workspace, params.target, now);
      const fromId = params.from !== undefined ? resolveReadTarget(workspace, params.from, now) : undefined;
      const allowed =
        fromId !== undefined ? workspace.canDeleteOccurrence(targetId, fromId) : workspace.canDeleteFromOwner(targetId);
      if (!allowed) {
        throw new LodeAppError(
          "FORBIDDEN",
          fromId !== undefined
            ? `Cannot remove occurrence of ${targetId} from ${fromId}`
            : `Cannot move ${targetId} to Trash`,
        );
      }
      return {
        preview: {
          wouldApply: true,
          target: targetId,
          ...(fromId !== undefined ? { parent: fromId } : {}),
          summary:
            fromId !== undefined
              ? `Would remove occurrence of ${targetId} from ${fromId}.`
              : `Would move ${targetId} to Trash.`,
        },
        plan: { targetId, fromId },
      };
    },
    ({ workspace, origin }, { targetId, fromId }) => {
      workspace.executeWithOrigin(origin, (scope) => {
        if (fromId !== undefined) {
          if (!deleteOccurrence(scope, { parent: fromId, node: targetId })) {
            throw new LodeAppError("FORBIDDEN", `Cannot remove occurrence of ${targetId} from ${fromId}`);
          }
          return;
        }
        if (!deleteFromOwner(scope, targetId)) {
          throw new LodeAppError("FORBIDDEN", `Cannot delete node ${targetId}`);
        }
      });
      const trashed = fromId === undefined || workspace.readAncestors(targetId)[0] === workspace.system.trash;
      return { removed: targetId, trashed };
    },
  ),

  "journal.read": readOp<"journal.read">(({ workspace, now }, params) => {
    const date = normalizeJournalDate(workspace, params.date, now);
    const depth = normalizeDepth(params.depth, 1);
    const journalId = workspace.findJournalPart(date, "day");
    if (journalId === undefined) {
      return { date, exists: false, children: [] };
    }
    const tree = buildTreeNode(workspace, journalId, depth, new Set());
    return { date, exists: true, node: readNodeSummary(workspace, journalId), children: tree.children ?? [] };
  }),

  "journal.add": writeOp<"journal.add", { date: string; depth: number }>(
    ({ workspace, now }, params) => {
      const date = normalizeJournalDate(workspace, params.date, now);
      const depth = normalizeDepth(params.depth, 1);
      const exists = workspace.findJournalPart(date, "day") !== undefined;
      const summary =
        params.text !== undefined
          ? exists
            ? `Would append "${params.text}" to journal ${date}.`
            : `Would create journal ${date} and append "${params.text}".`
          : exists
            ? `Journal ${date} already exists.`
            : `Would create journal ${date}.`;
      return {
        preview: { wouldApply: params.text !== undefined || !exists, parent: `journal:${date}`, summary },
        plan: { date, depth },
      };
    },
    ({ workspace, origin, now }, { date, depth }, params) => {
      const todayIso = workspace.workspaceTodayIso(now);
      const { journalId, addedId } = workspace.executeWithOrigin(origin, (scope) => {
        const dayId = findOrCreateJournalPart(scope, date, "day", todayIso);
        if (params.text === undefined) {
          return { journalId: dayId, addedId: undefined };
        }
        const created =
          params.text === "" ? create(scope, dayId) : createWithText(scope, dayId, [{ insert: params.text }]);
        if (created === undefined) {
          throw new LodeAppError("FORBIDDEN", `Cannot append to journal ${date}`);
        }
        return { journalId: dayId, addedId: created };
      });
      const tree = buildTreeNode(workspace, journalId, depth, new Set());
      return {
        date,
        exists: true,
        node: readNodeSummary(workspace, journalId),
        children: tree.children ?? [],
        ...(addedId !== undefined ? { added: readNodeSummary(workspace, addedId) } : {}),
      };
    },
  ),

  import: writeOp<"import", { parentPlan: ParentPlan; plannedRoots: readonly PlannedNodeCreation[] }>(
    ({ workspace, now }, params) => {
      if (!Array.isArray(params.nodes) || params.nodes.length === 0) {
        throw new LodeAppError("INVALID_INPUT", "Import requires a non-empty nodes array");
      }
      const nodes: readonly ImportNode[] = params.nodes;
      const parentPlan = planWriteParent(workspace, params.to ?? "home", now);
      if (parentPlan.kind === "node" && !workspace.canList(parentPlan.id)) {
        throw new LodeAppError("FORBIDDEN", `Cannot create child under ${parentPlan.id}`);
      }
      const catalog = readPublishedCatalog(workspace);
      const earlier: PlannedInstance[] = [];
      const options = { createTag: params.createTag === true, createField: params.createField === true };
      const plannedRoots = nodes.map((item) => planNodeCreationTree(workspace, catalog, item, options, earlier));
      const count = earlier.length;
      const parent = formatParentPlan(parentPlan);
      return {
        preview: {
          wouldApply: true,
          parent,
          summary: `Would import ${count} node(s) under ${parent}.`,
          details: { count },
        },
        plan: { parentPlan, plannedRoots },
      };
    },
    ({ workspace, origin, now }, { parentPlan, plannedRoots }) => {
      const todayIso = workspace.workspaceTodayIso(now);
      return workspace.executeWithOrigin(origin, (scope) => {
        const parent = resolvePlannedParent(scope, parentPlan);
        const created: NodeId[] = [];
        const createdTags = new Map<string, TagRef>();
        for (const root of plannedRoots) {
          executeNodeCreationTree(createdTags, scope, parent, root, undefined, created, todayIso);
        }
        return { parent, created };
      });
    },
  ),

  "history.status": readOp<"history.status">(({ workspace }) => ({
    canUndo: workspace.canUndo(),
    canRedo: workspace.canRedo(),
  })),
  "history.undo": historyStepOp<"history.undo">("undo"),
  "history.redo": historyStepOp<"history.redo">("redo"),
};
