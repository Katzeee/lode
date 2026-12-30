// Purpose: Executes atomic composite Vim outline commands as single-undo operations for the Kernel Editor API.

import {
  addTag,
  addressKey,
  create,
  createWithText,
  deleteOccurrences,
  editLineText,
  indentOccurrences,
  mergeForward,
  outdentOccurrences,
  pasteOutlineRows,
  sameAddress,
  type IndentTarget,
  type MovedOccurrence,
  type NodeAddress,
  type OccurrenceAddress,
  type OutdentTarget,
  type Workspace,
} from "@lode/core";
import type { Delta } from "loro-crdt";
import { defineCommandHandlers, enrichMoved, runsTextLength } from "./editor-commands-outline.ts";

/** Reads the authoritative UTF-16 length of an occurrence's editable line text (respecting host aliases). */
function readAuthoritativeLineLength(workspace: Workspace, line: OccurrenceAddress): number {
  const row = workspace.readOutline(line.parent).rows.find((entry) => sameAddress(entry.node, line.node));
  return runsTextLength(row !== undefined ? row.name : workspace.readNodeHeader(line.node).name);
}

export const vimCommandHandlers = defineCommandHandlers({
  vimChangeRows(workspace, command, exec) {
    const clearLen = readAuthoritativeLineLength(workspace, command.primary);
    return exec((scope) => {
      let changed = false;
      if (command.deleteRest.length > 0) {
        changed = deleteOccurrences(scope, command.deleteRest) || changed;
      }
      const delta: Delta<string>[] = [];
      if (clearLen > 0) {
        delta.push({ delete: clearLen });
      }
      if (command.replacement !== undefined && command.replacement.length > 0) {
        delta.push({ insert: command.replacement });
      }
      if (delta.length > 0) {
        changed = editLineText(scope, command.primary, delta) !== undefined || changed;
      }
      return changed || clearLen === 0;
    });
  },
  vimPasteItems(workspace, command, exec) {
    if (
      !workspace.canList(command.parent) ||
      (command.payload.kind === "items" && command.payload.items.length === 0)
    ) {
      return undefined;
    }
    const firstNode = exec((scope) => {
      if (command.deleteLines !== undefined && command.deleteLines.length > 0) {
        deleteOccurrences(scope, command.deleteLines);
      }
      let first: NodeAddress | undefined;
      let cursorPos = command.basePos;
      const append = (node: NodeAddress | undefined) => {
        if (node !== undefined) {
          first ??= node;
          cursorPos += 1;
        }
      };
      const createLine = (text: string) =>
        text.length > 0
          ? createWithText(scope, command.parent, [{ insert: text }], cursorPos)
          : create(scope, command.parent, cursorPos);
      for (let c = 0; c < Math.max(1, command.count); c++) {
        if (command.payload.kind === "items") {
          for (const item of command.payload.items) {
            const pasted = pasteOutlineRows(
              scope,
              { workspace: item.workspaceId, nodes: [item.node] },
              { kind: "insert", parent: command.parent, position: cursorPos },
              { atCaret: false },
            );
            if (pasted.length > 0) {
              for (const occ of pasted) {
                append(occ.node);
              }
            } else {
              append(createLine(item.text));
            }
          }
        } else {
          append(createLine(command.payload.text));
        }
      }
      return first;
    });
    return firstNode === undefined ? undefined : { node: firstNode, key: workspace.readStableId(firstNode) };
  },
  vimOpenRows(workspace, command, exec) {
    let basePos: number | undefined;
    if (command.tag === undefined) {
      if (command.openAsFirstChild) {
        basePos = 0;
      } else {
        const anchor = command.anchorNode;
        const realIndex =
          anchor === undefined
            ? -1
            : workspace.readOutline(command.parent).rows.findIndex((r) => sameAddress(r.node, anchor));
        const anchorIndex = realIndex >= 0 ? realIndex : command.fallbackIndex;
        basePos = command.placement === "open-above" ? anchorIndex : anchorIndex + 1;
      }
    }
    const lastNode = exec((scope) => {
      let last: NodeAddress | undefined;
      for (let i = 0; i < Math.max(1, command.count); i++) {
        const pos = basePos !== undefined ? basePos + i : undefined;
        const created =
          command.text.length > 0
            ? createWithText(scope, command.parent, [{ insert: command.text }], pos)
            : create(scope, command.parent, pos);
        if (created !== undefined) {
          if (command.tag !== undefined) {
            addTag(scope, [created], command.tag);
          }
          last = created;
        }
      }
      return last;
    });
    return lastNode === undefined ? undefined : { node: lastNode, key: workspace.readStableId(lastNode) };
  },
  vimShiftRows(workspace, command, exec) {
    const steps: (readonly MovedOccurrence[])[] = [];
    exec((scope) => {
      if (command.operator === "indent" && command.indentTargets !== undefined) {
        let currentTargets: readonly (OccurrenceAddress | IndentTarget)[] = command.indentTargets;
        for (let step = 0; step < command.repeats; step++) {
          const moved = indentOccurrences(scope, currentTargets);
          if (moved.length === 0) {
            break;
          }
          steps.push(moved);
          currentTargets = moved.map((entry) => entry.to);
        }
      } else if (command.operator === "outdent" && command.outdentTargets !== undefined) {
        const chains = new Map<string, readonly NodeAddress[]>(
          command.outdentTargets.map((t) => [`${addressKey(t.at.parent)}=>${addressKey(t.at.node)}`, t.ancestorChain]),
        );
        let currentTargets: readonly OutdentTarget[] = command.outdentTargets.map((t) => ({
          at: t.at,
          grandparent: t.grandparent,
        }));
        for (let step = 0; step < command.repeats && currentTargets.length > 0; step++) {
          const moved = outdentOccurrences(scope, currentTargets);
          if (moved.length === 0) {
            break;
          }
          steps.push(moved);
          const nextTargets: OutdentTarget[] = [];
          for (const entry of moved) {
            const prevChain = chains.get(`${addressKey(entry.from.parent)}=>${addressKey(entry.from.node)}`);
            if (prevChain !== undefined && entry.effect === "moved") {
              const nextChain = prevChain.slice(0, -1);
              chains.set(`${addressKey(entry.to.parent)}=>${addressKey(entry.to.node)}`, nextChain);
              const nextGrandparent = nextChain.at(-2);
              if (nextGrandparent !== undefined) {
                nextTargets.push({ at: entry.to, grandparent: nextGrandparent });
              }
            }
          }
          currentTargets = nextTargets;
        }
      }
    });
    return steps.map((moved) => enrichMoved(workspace, moved));
  },
  vimJoinRows(workspace, command, exec) {
    const initialLen = readAuthoritativeLineLength(workspace, command.primary);
    const nextLengths = command.mergeNext.map((node) =>
      readAuthoritativeLineLength(workspace, { parent: command.primary.parent, node }),
    );
    return exec((scope) => {
      let didJoin = false;
      let currentNameLen = initialLen;
      let firstJunction = currentNameLen;
      for (const [index, nextNode] of command.mergeNext.entries()) {
        const nextLen = nextLengths[index]!;
        if (!mergeForward(scope, command.primary, nextNode, command.primaryExpanded)) {
          break;
        }
        if (currentNameLen > 0 && nextLen > 0) {
          editLineText(scope, command.primary, [{ retain: currentNameLen }, { insert: " " }]);
          if (!didJoin) {
            firstJunction = currentNameLen;
          }
          currentNameLen += 1;
        } else if (!didJoin) {
          firstJunction = currentNameLen;
        }
        currentNameLen += nextLen;
        didJoin = true;
      }
      return didJoin ? firstJunction : undefined;
    });
  },
});
