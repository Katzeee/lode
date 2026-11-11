// Purpose: Edits a node's name, the one text every occurrence of the node reads.

import { isDeepStrictEqual } from "node:util";
import { LoroDoc, type Delta } from "loro-crdt";
import { nameOf, writableName } from "../graph/content.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { ANCHOR, configureText } from "../store/text.ts";
import type { Writer } from "../operations/writer.ts";
import { nodeForWrite } from "./address.ts";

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
export function editText(
  writer: Writer,
  address: NodeAddress,
  edit: readonly Delta<string>[],
): NodeAddress | undefined {
  const { graph } = writer;
  const current = resolveAddress(graph, address);
  const [before, after] = applied(nameOf(graph, storedNode(current)), edit);
  if (!isDeepStrictEqual(anchors(before), anchors(after)) || edit.some(marksInline)) {
    throw new Error("a text edit leaves inline mentions and dates to the inline commands");
  }
  if (isDeepStrictEqual(before, after)) {
    return current;
  }
  const node = nodeForWrite(writer, current);
  if (node === undefined) {
    return undefined;
  }
  writer.touch(node);
  writableName(graph, node).applyDelta([...edit]);
  return node;
}

/** The name before and after the edit, each as Loro normalizes it, computed on a detached text. */
function applied(name: readonly Delta<string>[], edit: readonly Delta<string>[]): [Delta<string>[], Delta<string>[]] {
  const doc = new LoroDoc();
  configureText(doc);
  const text = doc.getText("name");
  text.applyDelta([...name]);
  const before = text.toDelta();
  text.applyDelta([...edit]);
  return [before, text.toDelta()];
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
