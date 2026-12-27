// Purpose: Executes text, inline mention, and outline structural CRUD commands for the Kernel Editor API.

import {
  addTag,
  completeInlineMention,
  create,
  createWithText,
  deleteFromOwner,
  deleteOccurrence,
  deleteOccurrences,
  deleteText,
  editLineText,
  editText,
  enter,
  indentOccurrences,
  insertReference,
  isProjected,
  mergeBackward,
  mergeForward,
  move,
  moveOccurrencesDown,
  moveOccurrencesUp,
  outdentOccurrences,
  pasteOutlineRows,
  promote,
  publish,
  sameAddress,
  setDateValue,
  unlink,
  type Command,
  type MovedOccurrence,
  type NodeAddress,
  type OutlineNameRun,
  type Workspace,
} from "@lode/core";
import type { Delta } from "loro-crdt";
import type { EditorCommand, EditorCommandResultMap, EditorMovedOccurrenceResult } from "./editor-contract.ts";

export type EditorExec = <Args extends readonly unknown[], Result>(
  cmd: Command<Args, Result> & (Extract<NoInfer<Result>, PromiseLike<unknown>> extends never ? unknown : never),
  ...args: Args
) => Result;

export type OutlineEditorCommand = Extract<
  EditorCommand,
  {
    kind:
      | "editLineText"
      | "editText"
      | "deleteText"
      | "anchorEdit"
      | "setDateValue"
      | "unlink"
      | "completeInlineMention"
      | "create"
      | "createWithText"
      | "outlineEnter"
      | "deleteOccurrence"
      | "deleteOccurrences"
      | "deleteFromOwner"
      | "mergeBackward"
      | "mergeForward"
      | "indentOccurrences"
      | "outdentOccurrences"
      | "moveOccurrencesUp"
      | "moveOccurrencesDown"
      | "move"
      | "promote"
      | "publish"
      | "insertReference"
      | "pasteOutlineRows"
      | "materializeDraft";
  }
>;

export function runsTextLength(runs: readonly OutlineNameRun[]): number {
  return runs.reduce((total, run) => total + run.text.length, 0);
}

export function enrichMoved(workspace: Workspace, moved: readonly MovedOccurrence[]): EditorMovedOccurrenceResult[] {
  return moved.map((entry) => ({
    ...entry,
    toNodeKey: workspace.readStableId(entry.to.node),
    toParentKey: workspace.readStableId(entry.to.parent),
  }));
}

export function resolvePostMaterializeHost(
  workspace: Workspace,
  host: NodeAddress,
  parent: NodeAddress | undefined,
  hostKey: string | undefined,
): NodeAddress | undefined {
  if (!isProjected(host) || parent === undefined || hostKey === undefined) {
    return undefined;
  }
  const match = workspace.readOutline(parent).rows.find((row) => workspace.readStableId(row.node) === hostKey);
  return match?.node;
}

export function runOutlineEditorCommand(
  workspace: Workspace,
  command: OutlineEditorCommand,
  exec: EditorExec,
): EditorCommandResultMap[OutlineEditorCommand["kind"]] {
  switch (command.kind) {
    case "editLineText":
      return exec(editLineText, command.line, command.delta as readonly Delta<string>[]);
    case "editText":
      return exec(editText, command.address, command.delta as readonly Delta<string>[]);
    case "deleteText":
      return exec(deleteText, command.range);
    case "anchorEdit":
      return exec((scope) => {
        const updated = deleteText(scope, {
          host: command.host,
          start: command.deleteStart,
          end: command.deleteEnd,
        });
        return updated !== undefined && command.insertDelta.length > 0
          ? editText(scope, updated, command.insertDelta as readonly Delta<string>[])
          : updated;
      });
    case "setDateValue":
      return exec(setDateValue, command.address, command.isoDate);
    case "unlink":
      return exec(unlink, command.range);
    case "completeInlineMention": {
      const result = exec(
        completeInlineMention,
        {
          host: command.host,
          parent: command.parent,
          start: command.range.start,
          end: command.range.end,
          ...(command.expectedText !== undefined ? { expectedText: command.expectedText } : {}),
        },
        command.choice,
        {
          ...(command.query !== undefined ? { query: command.query } : {}),
          forceInline: command.forceInline,
        },
      );
      if (result === undefined) {
        return { result: undefined };
      }
      const replacedWithKey = result.kind === "plainRef" ? workspace.readStableId(result.node) : undefined;
      const plainRefNameLen =
        result.kind === "plainRef" ? runsTextLength(workspace.readNodeHeader(result.node).name) : undefined;
      const resolvedHost =
        result.kind === "inline"
          ? resolvePostMaterializeHost(workspace, result.host, command.parent, command.hostKey)
          : undefined;
      return {
        result,
        ...(replacedWithKey !== undefined ? { replacedWithKey } : {}),
        ...(plainRefNameLen !== undefined ? { plainRefNameLen } : {}),
        ...(resolvedHost !== undefined ? { resolvedHost } : {}),
      };
    }
    case "create": {
      const node = exec(create, command.parent, command.position);
      return node === undefined ? undefined : { node, key: workspace.readStableId(node) };
    }
    case "createWithText": {
      const node = exec(createWithText, command.parent, command.delta as readonly Delta<string>[], command.position);
      return node === undefined ? undefined : { node, key: workspace.readStableId(node) };
    }
    case "outlineEnter": {
      const node = exec(enter, command.line, command.range, command.expanded);
      if (node === undefined) {
        return undefined;
      }
      const nodeKey = workspace.readStableId(node);
      const isDirectChild = workspace
        .readOutline(command.line.node)
        .rows.some((entry) => sameAddress(entry.node, node));
      const parentRows = isDirectChild ? undefined : workspace.readOutline(command.line.parent).rows;
      const newIdx = parentRows?.findIndex((entry) => sameAddress(entry.node, node)) ?? -1;
      const anchorIdx = parentRows?.findIndex((entry) => sameAddress(entry.node, command.line.node)) ?? -1;
      const isSibling = !isDirectChild && newIdx >= 0;
      const insertBefore = isDirectChild || (isSibling && anchorIdx >= 0 && newIdx < anchorIdx);
      return { node, nodeKey, isDirectChild, isSibling, insertBefore };
    }
    case "deleteOccurrence":
      return exec(deleteOccurrence, command.line);
    case "deleteOccurrences":
      return exec(deleteOccurrences, command.lines);
    case "deleteFromOwner":
      return exec(deleteFromOwner, command.node);
    case "mergeBackward":
      return exec(mergeBackward, command.line, command.previous);
    case "mergeForward":
      return exec(mergeForward, command.line, command.next, command.expanded);
    case "indentOccurrences":
      return enrichMoved(workspace, exec(indentOccurrences, command.targets));
    case "outdentOccurrences":
      return enrichMoved(workspace, exec(outdentOccurrences, command.targets));
    case "moveOccurrencesUp":
      return enrichMoved(workspace, exec(moveOccurrencesUp, command.targets));
    case "moveOccurrencesDown":
      return enrichMoved(workspace, exec(moveOccurrencesDown, command.targets));
    case "move":
      return exec(move, command.line, command.destination, command.position);
    case "promote":
      return exec(promote, command.line);
    case "publish":
      return exec(publish, command.node);
    case "insertReference": {
      const occurrence = exec(insertReference, command.target, command.destination);
      if (occurrence === undefined) {
        return undefined;
      }
      return {
        occurrence,
        key: workspace.readStableId(occurrence.node),
        nameLen: runsTextLength(workspace.readNodeHeader(occurrence.node).name),
      };
    }
    case "pasteOutlineRows": {
      const pasted = exec(pasteOutlineRows, command.source, command.destination, command.options);
      const last = pasted.at(-1);
      if (last === undefined) {
        return undefined;
      }
      return {
        node: last.node,
        key: workspace.readStableId(last.node),
        nameLen: runsTextLength(workspace.readNodeHeader(last.node).name),
      };
    }
    case "materializeDraft": {
      const node = exec((scope) => {
        const created =
          command.delta !== undefined && command.delta.length > 0
            ? createWithText(scope, command.parent, command.delta as readonly Delta<string>[])
            : create(scope, command.parent);
        if (created !== undefined && command.tag !== undefined) {
          addTag(scope, [created], command.tag);
        }
        return created;
      });
      if (node === undefined) {
        return undefined;
      }
      return {
        node,
        key: workspace.readStableId(node),
        canTag: workspace.canTagFromText(node),
        canMention: workspace.canMentionFromText(node, undefined, command.parent),
      };
    }
  }
}
