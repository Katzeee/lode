// Purpose: Edits a node's name, the one text every occurrence of the node reads, and the text a line shows, which an alias redirects to its holder.

import { LoroDoc, type Delta } from "loro-crdt";
import { nameOf, writableName } from "../graph/content.ts";
import { isPresent } from "../graph/presence.ts";
import type { NodeId } from "../store/node-id.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { ANCHOR, configureText, nameLength } from "../store/text.ts";
import { lineTextTarget } from "../projection/line-text.ts";
import { canEditLineText, endOf } from "../operations/command-guards.ts";
import { canEditName, canList } from "../operations/guards.ts";
import type { Writer } from "../operations/writer.ts";
import { nodeForWrite, type OccurrenceAddress } from "./address.ts";
import { removeAliasFor, storedHolder } from "./alias.ts";
import { createAt, visiblePositionAt } from "./outline.ts";

/**
 * Applies `edit`, a text delta of inserts, deletes and mark changes, to the name of the node at
 * `address`, and returns the address now standing for it. The node's identity is shared by every
 * occurrence, so each reads the edit. A projected node materializes first and the edit goes into its
 * copy, whose first edit seeds the name from its base; one the copying never reaches is not edited and
 * yields undefined. An edit leaving the name unchanged writes nothing.
 *
 * Inline mentions and dates are written and removed by the inline commands, which also clean up what a
 * removed mention leaves; an edit that adds, removes or marks an inline anchor is refused here.
 */
/**
 * Creates a node owned and listed by `parent` and applies initial `edit` text delta in one atomic
 * command (matching the reference system's Ghost Placeholder first-keystroke write, reverting in one Undo).
 */
export function createWithText(
  writer: Writer,
  parent: NodeAddress,
  edit: readonly Delta<string>[],
  position?: number,
): NodeId | undefined {
  const { graph } = writer;
  const resolved = resolveAddress(graph, parent);
  if ((!isProjected(resolved) && !isPresent(graph, resolved)) || !canList(graph, endOf(resolved))) {
    return undefined;
  }
  const [before, after] = applied([], edit);
  if (!equalTextData(anchors(before), anchors(after)) || edit.some(marksInline)) {
    throw new Error("a text edit leaves inline mentions and dates to the inline commands");
  }
  if (equalTextData(before, after)) {
    return undefined;
  }
  const owner = nodeForWrite(writer, resolved);
  if (owner === undefined || !canList(graph, owner)) {
    return undefined;
  }
  const created = createAt(writer, owner, () => visiblePositionAt(graph, owner, position));
  write(writer, created, edit);
  return created;
}

export function editText(
  writer: Writer,
  address: NodeAddress,
  edit: readonly Delta<string>[],
): NodeAddress | undefined {
  const current = resolveAddress(writer.graph, address);
  if (!canEditName(writer.graph, endOf(current))) {
    return undefined;
  }
  if (!changesText(writer, current, edit)) {
    return current;
  }
  const node = nodeForWrite(writer, current);
  if (node !== undefined) {
    write(writer, node, edit);
  }
  return node;
}

/**
 * Applies `edit` to the text the line of `line.node` under `line.parent` shows. A line showing an alias,
 * a named holder of the pair where the node is listed as a reference or mentioned, edits the holder's
 * name. A non-template field line whose tuple owns its definition edits that definition's title, a
 * field definition edits its name under its own owner, and any other line edits its node. Inherited or
 * referenced field labels are refused without materializing. The holder is read before any
 * materialization, so an unchanged edit writes nothing; then the host materializes and the pair's
 * stored holder takes the edit. Returns the address written.
 *
 * Intentional difference from the reference system: an edit emptying the alias leaves its holder
 * associated with no name, so the line shows the node again while an empty holder stays. Here emptying
 * the alias is Remove alias.
 */
export function editLineText(
  writer: Writer,
  line: OccurrenceAddress,
  edit: readonly Delta<string>[],
): NodeAddress | undefined {
  if (!canEditLineText(writer.graph, line.parent, line.node)) {
    return undefined;
  }
  const target = lineTextTarget(writer.graph, line.parent, line.node);
  if (target.kind !== "alias") {
    return editText(writer, target.address, edit);
  }
  const holder = target.address;
  if (!changesText(writer, holder, edit)) {
    return resolveAddress(writer.graph, holder);
  }
  const [, after] = applied(nameOf(writer.graph, storedNode(holder)), edit);
  if (nameLength(after) === 0) {
    removeAliasFor(writer, line.parent, line.node);
    return undefined;
  }
  const stored = storedHolder(writer, line.parent, line.node);
  if (stored !== undefined) {
    write(writer, stored, edit);
  }
  return stored;
}

/** Whether `edit` changes the name `address` shows; an edit that adds, removes or marks an inline anchor is refused. */
function changesText(writer: Writer, address: NodeAddress, edit: readonly Delta<string>[]): boolean {
  const [before, after] = applied(nameOf(writer.graph, storedNode(address)), edit);
  if (!equalTextData(anchors(before), anchors(after)) || edit.some(marksInline)) {
    throw new Error("a text edit leaves inline mentions and dates to the inline commands");
  }
  return !equalTextData(before, after);
}

function write(writer: Writer, node: NodeId, edit: readonly Delta<string>[]): void {
  writer.touch(node);
  writableName(writer.graph, node).applyDelta([...edit]);
}

/** The name before and after the edit, each as Loro normalizes it, computed on a detached text. */
export function applied(
  name: readonly Delta<string>[],
  edit: readonly Delta<string>[],
): [Delta<string>[], Delta<string>[]] {
  const doc = new LoroDoc();
  try {
    configureText(doc);
    const text = doc.getText("name");
    text.applyDelta([...name]);
    const before = text.toDelta();
    text.applyDelta([...edit]);
    return [before, text.toDelta()];
  } finally {
    doc.free();
  }
}

/** Loro normalizes text to arrays and JSON-like records; attribute order has no meaning. */
function equalTextData(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (
    typeof left !== "object" ||
    left === null ||
    typeof right !== "object" ||
    right === null ||
    Array.isArray(left) !== Array.isArray(right)
  ) {
    return false;
  }
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && equalTextData(Reflect.get(left, key), Reflect.get(right, key)))
  );
}

/** Each inline anchor in order, with the mention or date it carries. */
function anchors(name: readonly Delta<string>[]): unknown[] {
  return name.flatMap((delta) => {
    const inserted = typeof delta.insert === "string" ? delta.insert : "";
    const { ref, date } = delta.attributes ?? {};
    return [...inserted].filter((char) => char === ANCHOR).map(() => ({ ref, date }));
  });
}

function marksInline(delta: Delta<string>): boolean {
  const attributes = delta.attributes ?? {};
  return "ref" in attributes || "date" in attributes;
}
