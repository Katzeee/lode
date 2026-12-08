// Purpose: Executes normalized, order-independent multi-occurrence indent and outdent commands in one Undo step and returns exact remapped results.

import { compareIds } from "../graph/relations.ts";
import type { Writer } from "../operations/writer.ts";
import { addressKey, sameAddress, type NodeAddress } from "../projection/address.ts";
import { outlineLines } from "../projection/outline.ts";
import { ownerAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { readLiveSearch, searchQueryAt } from "../search/reads.ts";
import { addressForWrite, lineIndex, type OccurrenceAddress } from "./address.ts";
import { indentInto, outdentInto, type IndentOptions } from "./outline.ts";

/** One occurrence with optional explicit visible destination (`null` = no visible sibling above) and expansion state. */
export type IndentTarget = Readonly<{
  at: OccurrenceAddress;
  above?: NodeAddress | null;
  aboveExpanded?: boolean;
}>;

/** One occurrence together with its grandparent along the visible outline path for outdenting. */
export type OutdentTarget = Readonly<{ at: OccurrenceAddress; grandparent: NodeAddress }>;

/**
 * Exact before/after occurrence mapping returned by batch structural operations:
 * - `"moved"`: `from` moved to `to` (callers remap selection/focus to `to`).
 * - `"referenced"`: `to` was inserted as a new reference while `from` stayed in place (e.g., live-search outdent).
 */
export type MovedOccurrence = Readonly<{
  from: OccurrenceAddress;
  to: OccurrenceAddress;
  effect: "moved" | "referenced";
}>;

function isWrappedTarget<T extends { at: OccurrenceAddress }>(entry: OccurrenceAddress | T): entry is T {
  return "at" in entry;
}

function pairKey(parent: NodeAddress, node: NodeAddress): string {
  return `${addressKey(parent)}=>${addressKey(node)}`;
}

/**
 * Indents multiple occurrences in normalized sibling order within one atomic Undo step.
 * Deduplicates occurrences, ignores caller array order within each parent, honors `above: null`
 * (first visible row in a filtered view refuses to indent into hidden siblings), and converts
 * collapsed references into local inline-ref hosts when `aboveExpanded === false`.
 */
export function indentOccurrences(
  writer: Writer,
  targets: readonly (OccurrenceAddress | IndentTarget)[],
): readonly MovedOccurrence[] {
  const { graph } = writer;
  type Normalized = {
    original: OccurrenceAddress;
    parent: NodeAddress;
    node: NodeAddress;
    parentKey: string;
    nodeKey: string;
    order: number;
    above?: NodeAddress | null;
    aboveExpanded?: boolean;
  };
  const seen = new Set<string>();
  const normalized: Normalized[] = [];
  const selectedByParent = new Map<string, Set<string>>();

  for (const raw of targets) {
    const target = isWrappedTarget(raw) ? raw : { at: raw };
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
    normalized.push({
      original: { parent, node },
      parent,
      node,
      parentKey,
      nodeKey,
      order,
      above: target.above === undefined || target.above === null ? target.above : resolveAddress(graph, target.above),
      aboveExpanded: target.aboveExpanded,
    });
  }

  const byParent = new Map<string, Normalized[]>();
  for (const item of normalized) {
    const group = byParent.get(item.parentKey) ?? [];
    group.push(item);
    byParent.set(item.parentKey, group);
  }

  const moved: MovedOccurrence[] = [];
  for (const [parentKey, group] of byParent) {
    group.sort((a, b) => a.order - b.order);
    const selectedSiblings = selectedByParent.get(parentKey)!;
    const movedDestination = new Map<string, NodeAddress>();

    for (const item of group) {
      if (item.above === null) {
        continue;
      }
      const parent = addressForWrite(writer, item.parent);
      const node = addressForWrite(writer, item.node);
      if (searchQueryAt(graph, parent) !== undefined) {
        continue;
      }
      const lines = outlineLines(graph, parent);
      const index = lines.findIndex((line) => sameAddress(line.node, node));
      if (index <= 0) {
        continue;
      }

      let explicitAbove = item.above === undefined ? undefined : addressForWrite(writer, item.above);
      let aboveExpanded = item.aboveExpanded;
      if (explicitAbove !== undefined) {
        const redirected = movedDestination.get(addressKey(explicitAbove));
        if (redirected !== undefined) {
          explicitAbove = redirected;
          aboveExpanded = true;
        }
      }

      const candidateAbove = explicitAbove ?? lines[index - 1]!.node;
      const candidateKey = addressKey(candidateAbove);
      if (selectedSiblings.has(candidateKey) && !movedDestination.has(candidateKey)) {
        continue;
      }

      const options: IndentOptions = {
        ...(explicitAbove !== undefined ? { above: explicitAbove } : {}),
        ...(aboveExpanded !== undefined ? { aboveExpanded } : {}),
      };
      const result = indentInto(writer, { parent, node }, options);
      if (result !== undefined) {
        movedDestination.set(item.nodeKey, result.occurrence.parent);
        moved.push({ from: item.original, to: result.occurrence, effect: result.effect });
      }
    }
  }
  return moved;
}

/**
 * Outdents multiple occurrences in normalized reverse sibling order within one atomic Undo step.
 * Deduplicates strictly by `(parent, node)`: when the same occurrence is targeted through two
 * different grandparents (e.g., original `P` under `G1` and reference `P` under `G2`), resolves the
 * target grandparent deterministically independent of input order (preferring `P`'s owner, then
 * lexicographic `addressKey` order).
 */
export function outdentOccurrences(writer: Writer, targets: readonly OutdentTarget[]): readonly MovedOccurrence[] {
  const { graph } = writer;
  type Normalized = {
    original: OccurrenceAddress;
    parent: NodeAddress;
    node: NodeAddress;
    grandparent: NodeAddress;
    grandparentOwnsParent: boolean;
    grandparentKey: string;
    groupKey: string;
    order: number;
  };
  const byOccurrence = new Map<string, Normalized>();

  for (const entry of targets) {
    const parent = resolveAddress(graph, entry.at.parent);
    const node = resolveAddress(graph, entry.at.node);
    const grandparent = resolveAddress(graph, entry.grandparent);
    if (lineIndex(graph, grandparent, parent) < 0) {
      continue;
    }
    let order = lineIndex(graph, parent, node);
    if (order < 0 && searchQueryAt(graph, parent) !== undefined) {
      const matches = readLiveSearch(graph, parent)?.matches ?? [];
      order = matches.findIndex((match) => sameAddress(match.node, node));
    }
    if (order < 0) {
      continue;
    }
    const occKey = pairKey(parent, node);
    const parentOwner = ownerAt(graph, parent);
    const grandparentOwnsParent = parentOwner !== undefined && sameAddress(parentOwner, grandparent);
    const grandparentKey = addressKey(grandparent);
    const candidate: Normalized = {
      original: { parent, node },
      parent,
      node,
      grandparent,
      grandparentOwnsParent,
      grandparentKey,
      groupKey: `${grandparentKey}=>${addressKey(parent)}`,
      order,
    };
    const existing = byOccurrence.get(occKey);
    if (
      existing === undefined ||
      (candidate.grandparentOwnsParent && !existing.grandparentOwnsParent) ||
      (candidate.grandparentOwnsParent === existing.grandparentOwnsParent &&
        compareIds(candidate.grandparentKey, existing.grandparentKey) < 0)
    ) {
      byOccurrence.set(occKey, candidate);
    }
  }

  const byGroup = new Map<string, Normalized[]>();
  for (const item of byOccurrence.values()) {
    const group = byGroup.get(item.groupKey) ?? [];
    group.push(item);
    byGroup.set(item.groupKey, group);
  }

  const moved: MovedOccurrence[] = [];
  for (const group of byGroup.values()) {
    group.sort((a, b) => b.order - a.order);
    for (const item of group) {
      const parent = addressForWrite(writer, item.parent);
      const node = addressForWrite(writer, item.node);
      const grandparent = addressForWrite(writer, item.grandparent);
      const result = outdentInto(writer, { parent, node }, grandparent);
      if (result !== undefined) {
        moved.push({ from: item.original, to: result.occurrence, effect: result.effect });
      }
    }
  }
  return moved;
}
