// Purpose: Deletes text from a host's name with the cleanup a removed mention leaves, and unlinks a mention while keeping its text.

import type { Delta } from "loro-crdt";
import { effectiveHolder } from "../graph/associations.ts";
import { hasName, nameOf, plainTextWithInlines, writableName } from "../graph/content.ts";
import { inlineNodes } from "../graph/inline.ts";
import { lists } from "../graph/occurrences.ts";
import { ownerOf } from "../graph/presence.ts";
import { referrers } from "../graph/referrers.ts";
import type { NodeId } from "../store/node-id.ts";
import { inlineMentions, nameLength, runs, type Format } from "../store/text.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { canUnlink } from "../operations/alias-guards.ts";
import { removeAliasAt } from "../operations/alias.ts";
import { deleteMe } from "../operations/delete.ts";
import type { Writer } from "../operations/writer.ts";
import { inlineRangeForWrite, type InlineRange } from "./address.ts";
import { applied } from "./text.ts";

const FORMATS: readonly Format[] = ["bold", "italic", "strike", "code"];

/**
 * Deletes the text `range` covers from the host's name, mentions and dates included, as one command; a
 * projected host materializes first. For each target the host mentioned and no longer mentions, in
 * mention order, the pair's alias is removed (`removeAliasAt`), and a target the host owns is then
 * deleted from it, to the top of Trash, whatever else lists or references it. A tuple or chat name
 * mentions nothing, so it cleans up nothing. An empty range writes nothing. Returns the host written.
 */
export function deleteText(writer: Writer, range: InlineRange): NodeAddress | undefined {
  const { graph } = writer;
  const host = resolveAddress(graph, range.host);
  if (range.start > range.end || range.end > nameLength(nameOf(graph, storedNode(host)))) {
    throw new Error("the range lies outside the host's name");
  }
  if (range.start === range.end) {
    return host;
  }
  const at = inlineRangeForWrite(writer, range);
  if (at === undefined) {
    return undefined;
  }
  const deletion: Delta<string>[] = [{ retain: at.start }, { delete: at.end - at.start }];
  const [, after] = applied(nameOf(graph, at.host), deletion);
  const kept = new Set(inlineMentions(after).map((mention) => mention.target));
  const removed = new Set(inlineNodes(graph, at.host).filter((target) => !kept.has(target)));
  for (const target of removed) {
    removeAliasAt(writer, at.host, target);
    if (ownerOf(graph, target) === at.host) {
      deleteMe(writer, target, at.host);
    }
  }
  writer.touch(at.host);
  writableName(graph, at.host).applyDelta(deletion);
  return at.host;
}

/**
 * Unlinks the mention at `range`, one mention anchor of the host's name, keeping its text, as one
 * command. Refused, before any materialization, for a range that is not one mention, and for a system
 * host, Trash, Schema or a tuple. The mention becomes the caption it shows, as plain text with the
 * mention's own formatting: the host's alias for the target when its holder is named, else the target's
 * name, nested mentions flattened. Then, if the host neither mentions nor lists the target any more, the
 * pair's alias is removed, and a target the host owns is deleted from it unless another node referenced
 * it before the edit. Returns whether the mention was unlinked.
 */
export function unlink(writer: Writer, range: InlineRange): boolean {
  const { graph } = writer;
  if (!canUnlink(graph, range.host, range.start, range.end)) {
    return false;
  }
  const at = inlineRangeForWrite(writer, range);
  const mention = at && inlineMentions(nameOf(graph, at.host)).find((each) => each.index === at.start);
  if (at === undefined || mention === undefined) {
    return false;
  }
  const { host } = at;
  const subject = mention.target;
  const referenced = referrers(graph, subject).some((node) => node !== host);
  replaceMention(writer, host, at.start, caption(writer, host, subject));
  if (!mentions(writer, host, subject) && !lists(graph, host, subject)) {
    removeAliasAt(writer, host, subject);
    if (ownerOf(graph, subject) === host && !referenced) {
      deleteMe(writer, subject, host);
    }
  }
  return true;
}

function caption(writer: Writer, host: NodeId, subject: NodeId): string {
  const holder = effectiveHolder(writer.graph, host, subject);
  const named = holder !== undefined && hasName(writer.graph, holder) ? holder : subject;
  return plainTextWithInlines(writer.graph, named);
}

/** The host's stored name, whatever its kind, still mentions the target. */
function mentions(writer: Writer, host: NodeId, target: NodeId): boolean {
  return inlineMentions(nameOf(writer.graph, host)).some((mention) => mention.target === target);
}

/**
 * Replaces the anchor at `nameIndex` of the host's name with `text`, which takes the anchor's own
 * formatting and no mark the text before it would extend over it.
 */
function replaceMention(writer: Writer, host: NodeId, nameIndex: number, text: string): void {
  const { graph } = writer;
  let runStart = 0;
  const anchor = runs(nameOf(graph, host)).find((run) => {
    const found = nameIndex < runStart + run.text.length;
    runStart += run.text.length;
    return found;
  });
  const attributes = Object.fromEntries(FORMATS.map((format) => [format, anchor?.[format] ?? null]));
  writer.touch(host);
  writableName(graph, host).applyDelta(
    text === ""
      ? [{ retain: nameIndex }, { delete: 1 }]
      : [{ retain: nameIndex }, { delete: 1 }, { insert: text, attributes }],
  );
}
