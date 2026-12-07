// Purpose: Runs Enter in a line's name as one command: it splits the name into a new right half, or creates an empty line at an edge.

import type { Delta } from "loro-crdt";
import { syncDoneState } from "../done/sync.ts";
import { nameOf, writableName } from "../graph/content.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { isTupleType } from "../graph/tuples.ts";
import type { NodeId } from "../store/node-id.ts";
import { inlineMentions, nameLength, sliceName } from "../store/text.ts";
import { isProjected } from "../projection/address.ts";
import { transferInline } from "../operations/inline-transfer.ts";
import { unwrapMention } from "../operations/mention-lines.ts";
import { enterAction, type NameRange, type Placement } from "../operations/split-guards.ts";
import type { Writer } from "../operations/writer.ts";
import { addressForWrite, nodeForWrite, occurrenceForWrite, type OccurrenceAddress } from "./address.ts";
import { createAt } from "./outline.ts";

/**
 * Enter over `range` of the line of `at.node` under `at.parent`, `expanded` saying whether the line shows
 * expanded (`enterAction` decides what happens; a refusal writes nothing, not even a copy). Returns the
 * node of the new line: the right half, the reference that replaced it, or the empty node created.
 *
 * **Split.** n keeps its identity, owner, kind, description, metanode, tags and children, and its name
 * keeps the part before the range; trailing tab, CR and LF are trimmed from both halves, as the reference
 * system's name sanitizer does; a new plain node r takes the part after it, marks and inline anchors
 * included, so a mark spanning the range covers both halves; the range itself is dropped. A projected
 * line materializes first and its copy is n. r is n's first child when the line shows expanded, else it
 * goes right after n, owned by n's parent. Each target r now mentions and n's kept part does not moves to
 * r with its inline ownership and n's holder for it (`transferInline`). Then each half whose name is
 * one mention under the line's parent, n first, is replaced by a reference to its target
 * (`unwrapMention`). One undo step; its Undo sends r to the top of Trash, nameless.
 *
 * Intentional differences from the reference system:
 * - the holder and the inline ownership of a target n's kept part still mentions stay with n, where the
 *   reference system moves them to r and n then shows the bare target;
 * - a collapsed projected line directly under its instance stores r right after its copy, where the
 *   reference system lists r before the copy exists and the copy is then appended after it.
 *
 * Text another replica inserts concurrently inside the moved part stays in n: the split deletes the
 * characters it observed and writes those into r.
 */
export function enter(writer: Writer, at: OccurrenceAddress, range: NameRange, expanded: boolean): NodeId | undefined {
  const action = enterAction(writer.graph, at.parent, at.node, range, expanded);
  if (action === undefined) {
    return undefined;
  }
  if (action.type === "create") {
    const spot = placementForWrite(writer, action.placement);
    return spot && createAt(writer, spot.owner, spot.visiblePosition);
  }
  return split(writer, at, range, action.placement);
}

function split(writer: Writer, at: OccurrenceAddress, range: NameRange, placement: Placement): NodeId | undefined {
  const { graph } = writer;
  const occurrence = occurrenceForWrite(writer, at);
  const spot = occurrence && placementForWrite(writer, placement);
  if (occurrence === undefined || spot === undefined) {
    return undefined;
  }
  const { node } = occurrence;
  const name = nameOf(graph, node);
  const length = nameLength(name);
  const left = trimEnd(sliceName(name, 0, range.start));
  const right = trimEnd(sliceName(name, range.end, length));
  const kept = new Set(inlineMentions(left).map((mention) => mention.target));
  const half = createAt(writer, spot.owner, spot.visiblePosition);
  writableName(graph, half).applyDelta(right);
  writer.touch(node);
  const keptLength = nameLength(left);
  writableName(graph, node).applyDelta([{ retain: keptLength }, { delete: length - keptLength }]);
  transferInline(
    writer,
    node,
    half,
    inlineMentions(right)
      .map((mention) => mention.target)
      .filter((target) => !kept.has(target)),
  );
  const unwrappedLeft = unwrapMention(writer, spot.owner, node);
  const unwrappedRight = unwrapMention(writer, spot.owner, half);
  if ((unwrappedLeft !== undefined || unwrappedRight !== undefined) && isTupleType(graph, spot.owner)) {
    syncDoneState(writer, spot.owner);
  }
  return unwrappedRight ?? half;
}

/**
 * The owner a placement writes into, materialized, and the visible listing position it names, read once
 * the owner is written. A node it is placed beside resolves through this command's copies; one the
 * owner does not list places before it at the top and after it at the end. `visiblePosition` is a
 * position in the owner's visible listing, which `createAt` turns into an entry index (§4.2).
 */
function placementForWrite(
  writer: Writer,
  placement: Placement,
): { owner: NodeId; visiblePosition: () => number | undefined } | undefined {
  const owner = nodeForWrite(writer, placement.parent);
  if (owner === undefined) {
    return undefined;
  }
  const visibleIndexAt = (anchor: Parameters<typeof addressForWrite>[1]) => {
    const resolved = addressForWrite(writer, anchor);
    return isProjected(resolved) ? -1 : listedNodes(writer.graph, owner).indexOf(resolved);
  };
  const visiblePosition = (): number | undefined => {
    if ("at" in placement) {
      return placement.at === "first" ? 0 : undefined;
    }
    if ("before" in placement) {
      return Math.max(visibleIndexAt(placement.before), 0);
    }
    const visibleIndex = visibleIndexAt(placement.after);
    return visibleIndex < 0 ? undefined : visibleIndex + 1;
  };
  return { owner, visiblePosition };
}

/**
 * A half's name without trailing tab, CR or LF, as the reference system's name sanitizer leaves it; a
 * mark travels with the characters it covers.
 */
function trimEnd(name: readonly Delta<string>[]): Delta<string>[] {
  const length = nameLength(name);
  const text = name.map((delta) => delta.insert ?? "").join("");
  const kept = text.replace(/[\t\r\n]+$/, "").length;
  return kept === length ? [...name] : sliceName(name, 0, kept);
}
