// Purpose: Deletes text from a host's name with the cleanup a removed mention leaves, and unlinks a mention while keeping its text.

import type { Delta } from "loro-crdt";
import { nameOf, writableName } from "../graph/content.ts";
import { inlineNodes } from "../graph/inline.ts";
import { lists } from "../graph/occurrences.ts";
import { ownerOf } from "../graph/presence.ts";
import { referrers } from "../graph/referrers.ts";
import type { NodeId } from "../store/node-id.ts";
import { dateInsert, FORMATS, inlineDates, inlineMentions, nameLength, parseIsoDateMark, runs } from "../store/text.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { mentionCaption } from "../projection/line-text.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { canUnlink } from "../operations/alias-guards.ts";
import { removeAliasAt } from "../operations/alias.ts";
import { endOf } from "../operations/command-guards.ts";
import { deleteMe } from "../operations/delete.ts";
import { canEditName } from "../operations/guards.ts";
import type { Writer } from "../operations/writer.ts";
import { inlineRangeForWrite, nodeForWrite, type InlineRange } from "./address.ts";
import { applied } from "./text.ts";
import { workspaceTodayIso } from "../workspace/settings.ts";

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
  if (!canEditName(graph, endOf(host))) {
    return undefined;
  }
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
 * command. Refused, before any materialization, for a range that is not one mention, for a locked
 * name, or for a tuple. The mention becomes the caption it shows, as plain text with the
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
  replaceMention(writer, host, at.start, mentionCaption(graph, host, subject));
  if (!mentions(writer, host, subject) && !lists(graph, host, subject)) {
    removeAliasAt(writer, host, subject);
    if (ownerOf(graph, subject) === host && !referenced) {
      deleteMe(writer, subject, host);
    }
  }
  return true;
}

/**
 * Replaces a node's name with an inline date mark (`YYYY-MM-DD` or `YYYY-MM-DD/YYYY-MM-DD`), or
 * clears its name when `dateIso` is empty, running standard inline mention cleanup if the previous
 * name held mentions. Returns the written node id, or `undefined` when refused or unchanged.
 */
export function setDateValue(writer: Writer, address: NodeAddress, dateIso: string): NodeId | undefined {
  const { graph } = writer;
  const resolvedDate = dateIso === "today" ? workspaceTodayIso(graph) : dateIso;
  const host = resolveAddress(graph, address);
  if (!canEditName(graph, endOf(host)) || (resolvedDate !== "" && parseIsoDateMark(resolvedDate) === undefined)) {
    return undefined;
  }
  const stored = storedNode(host);
  const currentName = nameOf(graph, stored);
  const currentDates = inlineDates(currentName);
  const currentLength = nameLength(currentName);
  if (
    (resolvedDate === "" && currentLength === 0) ||
    (resolvedDate !== "" && currentLength === 1 && currentDates.length === 1 && currentDates[0] === resolvedDate)
  ) {
    return undefined;
  }
  const node = nodeForWrite(writer, host);
  if (node === undefined) {
    return undefined;
  }
  const priorMentions = new Set(inlineNodes(graph, node));
  for (const target of priorMentions) {
    removeAliasAt(writer, node, target);
    if (ownerOf(graph, target) === node) {
      deleteMe(writer, target, node);
    }
  }
  writer.touch(node);
  const text = writableName(graph, node);
  if (text.length > 0) {
    text.delete(0, text.length);
  }
  if (resolvedDate !== "") {
    text.applyDelta([dateInsert(resolvedDate)]);
  }
  return node;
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
