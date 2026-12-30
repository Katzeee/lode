// Purpose: Executes normalized, order-independent multi-occurrence sibling reordering (including visible-neighbor jumps over hidden columns) in one Undo step.

import { canMoveOccurrence, canMoveOutlineOccurrence } from "../operations/command-guards.ts";
import type { Writer } from "../operations/writer.ts";
import { addressKey, sameAddress, type NodeAddress } from "../projection/address.ts";
import { outlineLines } from "../projection/outline.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { findJournalPart, findOrCreateJournalPart } from "../workspace/journal.ts";
import { workspaceTodayIso } from "../workspace/settings.ts";
import { addressForWrite, lineIndex, occurrenceForWrite, type OccurrenceAddress } from "./address.ts";
import { move, moveAndLeaveReference } from "./outline.ts";
import type { MovedOccurrence } from "./outline-batch.ts";

/** One occurrence with optional explicit visible neighbor (`null` = no visible sibling in move direction). */
export type MoveTarget = Readonly<{
  at: OccurrenceAddress;
  neighbor?: NodeAddress | null;
}>;

function isMoveTarget(entry: OccurrenceAddress | MoveTarget): entry is MoveTarget {
  return "at" in entry;
}

function pairKey(parent: NodeAddress, node: NodeAddress): string {
  return `${addressKey(parent)}=>${addressKey(node)}`;
}

function moveOccurrencesDirection(
  writer: Writer,
  targets: readonly (OccurrenceAddress | MoveTarget)[],
  direction: "up" | "down",
): readonly MovedOccurrence[] {
  const { graph } = writer;
  type Normalized = {
    original: OccurrenceAddress;
    parent: NodeAddress;
    node: NodeAddress;
    nodeKey: string;
    order: number;
    neighbor?: NodeAddress | null;
  };
  const seen = new Set<string>();
  const byParent = new Map<string, Normalized[]>();
  const selectedByParent = new Map<string, Set<string>>();

  for (const raw of targets) {
    const target = isMoveTarget(raw) ? raw : { at: raw };
    const parent = resolveAddress(graph, target.at.parent);
    const node = resolveAddress(graph, target.at.node);
    const key = pairKey(parent, node);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const order = lineIndex(graph, parent, node);
    if (order < 0) {
      continue;
    }
    const parentKey = addressKey(parent);
    const nodeKey = addressKey(node);
    const set = selectedByParent.get(parentKey) ?? new Set<string>();
    set.add(nodeKey);
    selectedByParent.set(parentKey, set);
    const group = byParent.get(parentKey) ?? [];
    group.push({
      original: { parent, node },
      parent,
      node,
      nodeKey,
      order,
      neighbor:
        target.neighbor === undefined || target.neighbor === null
          ? target.neighbor
          : resolveAddress(graph, target.neighbor),
    });
    byParent.set(parentKey, group);
  }

  const moved: MovedOccurrence[] = [];
  for (const [parentKey, group] of byParent) {
    group.sort((a, b) => (direction === "up" ? a.order - b.order : b.order - a.order));
    const selectedSiblings = selectedByParent.get(parentKey)!;
    const blocked = new Set<string>();
    for (const item of group) {
      if (item.neighbor === null) {
        blocked.add(item.nodeKey);
        continue;
      }
      const parent = addressForWrite(writer, item.parent);
      const node = addressForWrite(writer, item.node);
      const lines = outlineLines(graph, parent);
      const index = lines.findIndex((line) => sameAddress(line.node, node));
      if (index < 0) {
        blocked.add(item.nodeKey);
        continue;
      }
      let targetIndex: number;
      if (item.neighbor === undefined) {
        const neighborIndex = direction === "up" ? index - 1 : index + 1;
        if (neighborIndex < 0 || neighborIndex >= lines.length || blocked.has(addressKey(lines[neighborIndex]!.node))) {
          blocked.add(item.nodeKey);
          continue;
        }
        targetIndex = neighborIndex;
      } else {
        const originalNeighborKey = addressKey(item.neighbor);
        const neighbor = addressForWrite(writer, item.neighbor);
        const neighborIdx = lines.findIndex((line) => sameAddress(line.node, neighbor));
        const valid = direction === "up" ? neighborIdx >= 0 && neighborIdx < index : neighborIdx > index;
        if (!valid || blocked.has(originalNeighborKey)) {
          blocked.add(item.nodeKey);
          continue;
        }
        targetIndex = selectedSiblings.has(originalNeighborKey)
          ? direction === "up"
            ? neighborIdx + 1
            : neighborIdx - 1
          : neighborIdx;
      }
      if (!move(writer, { parent, node }, parent, targetIndex)) {
        blocked.add(item.nodeKey);
        continue;
      }
      const written = occurrenceForWrite(writer, { parent, node });
      moved.push({
        from: item.original,
        to: written ?? { parent: addressForWrite(writer, parent), node: addressForWrite(writer, node) },
        effect: "moved",
      });
    }
  }
  return moved;
}

/** Moves multiple occurrences up by one visible sibling slot within their respective parents in one Undo step. */
export function moveOccurrencesUp(
  writer: Writer,
  targets: readonly (OccurrenceAddress | MoveTarget)[],
): readonly MovedOccurrence[] {
  return moveOccurrencesDirection(writer, targets, "up");
}

/** Moves multiple occurrences down by one visible sibling slot within their respective parents in one Undo step. */
export function moveOccurrencesDown(
  writer: Writer,
  targets: readonly (OccurrenceAddress | MoveTarget)[],
): readonly MovedOccurrence[] {
  return moveOccurrencesDirection(writer, targets, "down");
}

export type MoveDestination = NodeAddress | Readonly<{ kind: "today" }>;

/**
 * Moves (or moves and leaves a reference for) multiple occurrences to `destination` in one Undo
 * step. Validates movable occurrences before materializing Today so an all-refused request writes
 * nothing, and skips same-parent moves when no explicit `position` is supplied.
 */
export function moveOccurrencesTo(
  writer: Writer,
  lines: readonly OccurrenceAddress[],
  destination: MoveDestination,
  options: Readonly<{ leaveReference?: boolean; position?: number }> = {},
): number {
  const { graph } = writer;
  const leaveReference = options.leaveReference === true;
  const deduped: OccurrenceAddress[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const key = pairKey(resolveAddress(graph, line.parent), resolveAddress(graph, line.node));
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(line);
    }
  }
  if (deduped.length === 0) {
    return 0;
  }

  let target: NodeAddress;
  if (typeof destination === "object" && "kind" in destination) {
    const todayIso = workspaceTodayIso(graph);
    const existing = findJournalPart(graph, todayIso, "day");
    if (existing !== undefined) {
      target = existing;
    } else {
      const anyMovable = deduped.some((line) => canMoveOccurrence(graph, line.parent, line.node, { leaveReference }));
      if (!anyMovable) {
        return 0;
      }
      target = findOrCreateJournalPart(writer, todayIso, "day", todayIso);
    }
  } else {
    target = destination;
  }

  const resolvedTarget = resolveAddress(graph, target);
  let count = 0;
  let offset = options.position;
  for (const line of deduped) {
    const resolvedParent = resolveAddress(graph, line.parent);
    if (offset === undefined && sameAddress(resolvedParent, resolvedTarget)) {
      continue;
    }
    if (!canMoveOutlineOccurrence(graph, line.parent, line.node, target, { leaveReference })) {
      continue;
    }
    const moved = leaveReference
      ? moveAndLeaveReference(writer, line, target, offset)
      : move(writer, line, target, offset);
    if (moved) {
      count += 1;
      if (offset !== undefined) {
        offset += 1;
      }
    }
  }
  return count;
}
