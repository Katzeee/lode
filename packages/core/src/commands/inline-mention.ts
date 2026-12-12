// Purpose: Completes inline `@` / `[[` node mentions atomically, handling whole-line plain-ref conversion, Library reuse, inline insertion, and contextual alias creation in one command.

import type { Delta } from "loro-crdt";
import { syncDoneState } from "../done/sync.ts";
import { nameOf, writableName } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { inlineNodes } from "../graph/inline.ts";
import { lists } from "../graph/occurrences.ts";
import { isInTrash, ownerOf } from "../graph/presence.ts";
import { liveAssocRecords } from "../graph/relations.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { isTupleType } from "../graph/tuples.ts";
import { removeAliasAt, setAliasAt } from "../operations/alias.ts";
import { deleteMe } from "../operations/delete.ts";
import { canChangeOwner, canDelete, canList, canRemoveChild, isSpecialRootNode } from "../operations/guards.ts";
import { listUnder } from "../operations/listing.ts";
import {
  canCompleteInlineMention,
  fillsTemplateSlot,
  isInlineMentionTarget,
  isSimpleTextLine,
  replaceChildWith,
} from "../operations/mention-lines.ts";
import { setOwner } from "../operations/owner.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { ANCHOR, inlineMentions, mentionInsert, sliceName } from "../store/text.ts";
import { nodeForWrite } from "./address.ts";
import { applied } from "./text.ts";

export type InlineMentionTarget = Readonly<{
  /** The node whose name holds the typed trigger/query range (or selected text). */
  host: NodeAddress;
  /** The outline parent showing `host`, when invoked from an outline row (validated via `shownUnder` and enables whole-line plain-ref conversion/reuse). */
  parent?: NodeAddress;
  /** UTF-16 start offset in `host`'s name (inclusive). */
  start: number;
  /** UTF-16 end offset in `host`'s name (exclusive). */
  end: number;
  /** Optional exact UTF-16 slice expected at `[start, end)`; mismatches refuse with zero writes. */
  expectedText?: string;
}>;

export type InlineMentionChoice =
  Readonly<{ kind: "existing"; node: NodeId }> | Readonly<{ kind: "create"; name: string }>;

export type CompleteInlineMentionOptions = Readonly<{
  /** Raw query without leading `@` / `[[`, matched against `host`'s name for whole-line conversion (`We`). */
  query?: string;
  /** Skips the whole-line plain-ref fast path (e.g. Shift+Enter or selection-alias mode). */
  forceInline?: boolean;
  /** Contextual alias set for `(host, target)` in the same transaction (selection `@` mode). */
  aliasText?: string;
}>;

export type InlineMentionResult =
  | Readonly<{ kind: "inline"; host: NodeId; target: NodeId; caret: number }>
  | Readonly<{ kind: "plainRef"; parent: NodeId; node: NodeId; reused: boolean }>;

/**
 * Completes an inline `@` / `[[` mention over `[target.start, target.end)` of `target.host` as one
 * atomic command (one Undo step), matching the reference system's unified `x9e` -> `Ue` / `S9e`
 * pipeline:
 *
 * 1. **Whole-line create reuse (`Ke` / `Vat`)**: when `choice.kind === "create"` and `host` is a
 *    simple owned line under `parent` eligible for reuse in `Library`, keeps the same node ID,
 *    lists it at the end of `Library`, moves its owner to `Library`, trims its name via a minimal
 *    CRDT delta (so concurrent whole-line Creates whose cleaned name sits intact in the existing
 *    text converge without duplicating it), and leaves the original slot under `parent` as a
 *    reference.
 * 2. **Resolve or create target (`x9e(createInStash: true)`)**: uses `choice.node` for an existing
 *    target, or allocates a new node at the end of `Library` for `create`.
 * 3. **Place target (`Ue` / `S9e`)**: when `host` is a simple owned line under `parent` whose whole
 *    name matches the query (`We`), `forceInline` is not set, and `parent` does not already list the
 *    target (covering both existing targets and newly created Library nodes when `Vat` could not
 *    reuse `host`), replaces `host` in place with a plain reference; otherwise replaces `[start, end)`
 *    with an inline mention anchor (running removed-mention cleanup if needed) and sets `aliasText`.
 *
 * Refuses with zero writes, zero materialization, and zero orphan allocation when the occurrence is
 * stale (deleted/moved), the host/target is invalid, the range is out of bounds or cuts a UTF-16
 * surrogate pair, or `expectedText` no longer matches the live name.
 *
 * Intentional difference from the reference system: whole-line plain-ref replacement (`Ue`) requires
 * `ownerOf(host) === parent` (matching `Vat` and `unwrapInlineRef`), because editing a reference row
 * edits the target node's own name — replacing the occurrence under `parent` would leave the
 * original node mutated to `@query` elsewhere.
 */
export function completeInlineMention(
  writer: Writer,
  target: InlineMentionTarget,
  choice: InlineMentionChoice,
  options?: CompleteInlineMentionOptions,
): InlineMentionResult | undefined {
  const { graph } = writer;
  const resolvedHost = resolveAddress(graph, target.host);
  const resolvedParent = target.parent === undefined ? undefined : resolveAddress(graph, target.parent);
  if (!canCompleteInlineMention(graph, resolvedHost, resolvedParent)) {
    return undefined;
  }
  const currentName = nameOf(graph, storedNode(resolvedHost));
  const fullText = plainUtf16(currentName);
  const fullLength = fullText.length;
  if (
    !Number.isSafeInteger(target.start) ||
    !Number.isSafeInteger(target.end) ||
    target.start < 0 ||
    target.start > target.end ||
    target.end > fullLength ||
    cutsSurrogatePair(fullText, target.start) ||
    cutsSurrogatePair(fullText, target.end)
  ) {
    return undefined;
  }
  const replacedText = plainUtf16(sliceName(currentName, target.start, target.end));
  if (target.expectedText !== undefined && replacedText !== target.expectedText) {
    return undefined;
  }

  let createName = "";
  if (choice.kind === "existing") {
    if (!isInlineMentionTarget(graph, resolvedHost, choice.node)) {
      return undefined;
    }
  } else {
    createName = sanitizeCreateName(choice.name);
    if (createName === "" || !canList(graph, graph.system.library)) {
      return undefined;
    }
  }

  const storedParent = resolvedParent !== undefined && !isProjected(resolvedParent) ? resolvedParent : undefined;
  const storedHostForWholeLine = !isProjected(resolvedHost) ? resolvedHost : undefined;
  const wantsWholeLine =
    storedParent !== undefined &&
    storedHostForWholeLine !== undefined &&
    options?.forceInline !== true &&
    options?.aliasText === undefined &&
    matchesWholeLine(fullText, target.start, target.end, options?.query);

  // 1. Whole-line Create reuse (Ke / Vat): keep the same ID in Library with a minimal CRDT name delta.
  if (
    wantsWholeLine &&
    choice.kind === "create" &&
    canReuseHostInLibrary(graph, storedParent, storedHostForWholeLine)
  ) {
    const { library } = graph.system;
    listUnder(writer, storedHostForWholeLine, library);
    setOwner(writer, storedHostForWholeLine, library);
    const renameDelta = minimalNameDelta(fullText, createName);
    if (renameDelta.length > 0) {
      writer.touch(storedHostForWholeLine);
      writableName(graph, storedHostForWholeLine).applyDelta(renameDelta);
    }
    if (isTupleType(graph, storedParent)) {
      syncDoneState(writer, storedParent);
    }
    return { kind: "plainRef", parent: storedParent, node: storedHostForWholeLine, reused: true };
  }

  // 2. Resolve existing target or allocate a new Library node.
  const storedHost = nodeForWrite(writer, target.host);
  if (storedHost === undefined) {
    return undefined;
  }

  let targetId: NodeId;
  if (choice.kind === "existing") {
    if (choice.node === storedHost) {
      return undefined;
    }
    targetId = choice.node;
  } else {
    targetId = newNodeId();
    writer.create([{ id: targetId, parent: graph.system.library, listed: true }]);
    writableName(graph, targetId).insert(0, createName);
  }

  // 3. Place target: whole-line plainRef (Ue) when eligible, otherwise inline mention (S9e).
  if (
    wantsWholeLine &&
    storedHost === storedHostForWholeLine &&
    canReplaceWithPlainRef(graph, storedParent, storedHost, targetId)
  ) {
    replaceChildWith(writer, storedParent, storedHost, targetId);
    if (isTupleType(graph, storedParent) || isTupleType(graph, targetId)) {
      syncDoneState(writer, storedParent);
    }
    return { kind: "plainRef", parent: storedParent, node: targetId, reused: false };
  }

  const edit: Delta<string>[] = [
    ...(target.start > 0 ? [{ retain: target.start }] : []),
    ...(target.end > target.start ? [{ delete: target.end - target.start }] : []),
    mentionInsert(targetId),
  ];
  const [, after] = applied(nameOf(graph, storedHost), edit);
  const kept = new Set(inlineMentions(after).map((mention) => mention.target));
  const removed = new Set(inlineNodes(graph, storedHost).filter((node) => !kept.has(node)));
  for (const oldTarget of removed) {
    removeAliasAt(writer, storedHost, oldTarget);
    if (ownerOf(graph, oldTarget) === storedHost) {
      deleteMe(writer, oldTarget, storedHost);
    }
  }
  writer.touch(storedHost);
  writableName(graph, storedHost).applyDelta(edit);

  if (options?.aliasText !== undefined && options.aliasText !== "") {
    setAliasAt(writer, storedHost, targetId, options.aliasText);
  }
  return { kind: "inline", host: storedHost, target: targetId, caret: target.start + 1 };
}

function plainUtf16(deltas: readonly Delta<string>[]): string {
  return deltas.map((delta) => (typeof delta.insert === "string" ? delta.insert : "")).join("");
}

function cutsSurrogatePair(text: string, index: number): boolean {
  if (index <= 0 || index >= text.length) {
    return false;
  }
  const prev = text.charCodeAt(index - 1);
  const next = text.charCodeAt(index);
  return prev >= 0xd800 && prev <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
}

function sanitizeCreateName(raw: string): string {
  return raw.replace(/[\t\r\n]+/g, " ").trim();
}

/**
 * Computes a minimal CRDT text delta transforming `raw` into `next`. When `next` already appears
 * intact after any leading `@` / `[[` trigger, only surrounding prefix/suffix characters are deleted
 * (preserving every character's CRDT identity so concurrent identical whole-line Creates converge on
 * one copy). When new characters must be inserted (e.g. control-character replacement), standard
 * Loro CRDT text insertion merge applies.
 */
function minimalNameDelta(raw: string, next: string): Delta<string>[] {
  if (raw === next) {
    return [];
  }
  const bodyStart = raw.startsWith("[[") ? 2 : raw.startsWith("@") ? 1 : 0;
  const intactAt = next.length > 0 ? raw.indexOf(next, bodyStart) : -1;
  if (intactAt >= 0 && !cutsSurrogatePair(raw, intactAt) && !cutsSurrogatePair(raw, intactAt + next.length)) {
    const delta: Delta<string>[] = [];
    if (intactAt > 0) {
      delta.push({ delete: intactAt });
    }
    const trailing = raw.length - (intactAt + next.length);
    if (trailing > 0) {
      delta.push({ retain: next.length }, { delete: trailing });
    }
    return delta;
  }
  let prefix = 0;
  const maxPrefix = Math.min(raw.length, next.length);
  while (prefix < maxPrefix && raw.charCodeAt(prefix) === next.charCodeAt(prefix)) {
    prefix++;
  }
  if (cutsSurrogatePair(raw, prefix) || cutsSurrogatePair(next, prefix)) {
    prefix--;
  }
  let suffix = 0;
  const maxSuffix = Math.min(raw.length - prefix, next.length - prefix);
  while (suffix < maxSuffix && raw.charCodeAt(raw.length - 1 - suffix) === next.charCodeAt(next.length - 1 - suffix)) {
    suffix++;
  }
  if (cutsSurrogatePair(raw, raw.length - suffix) || cutsSurrogatePair(next, next.length - suffix)) {
    suffix--;
  }
  const deleteCount = raw.length - prefix - suffix;
  const insertText = next.slice(prefix, next.length - suffix);
  const delta: Delta<string>[] = [];
  if (prefix > 0) {
    delta.push({ retain: prefix });
  }
  if (deleteCount > 0) {
    delta.push({ delete: deleteCount });
  }
  if (insertText.length > 0) {
    delta.push({ insert: insertText });
  }
  return delta;
}

function matchesWholeLine(raw: string, start: number, end: number, query: string | undefined): boolean {
  if (start !== 0 || end !== raw.length || raw.length === 0 || raw.includes(ANCHOR)) {
    return false;
  }
  if (query === undefined) {
    return raw.startsWith("@") || raw.startsWith("[[");
  }
  const stripped = raw.startsWith("[[") ? raw.slice(2) : raw.startsWith("@") ? raw.slice(1) : raw;
  return stripped === query;
}

function canReplaceWithPlainRef(graph: Graph, parent: NodeId, host: NodeId, target: NodeId): boolean {
  return (
    parent !== target &&
    !lists(graph, parent, target) &&
    ownerOf(graph, host) === parent &&
    lists(graph, parent, host) &&
    !isInTrash(graph, host) &&
    canList(graph, parent) &&
    canRemoveChild(graph, parent, host) &&
    canDelete(graph, host, parent) &&
    canChangeOwner(graph, host, graph.system.trash) &&
    isSimpleTextLine(graph, host) &&
    liveAssocRecords(graph, host).length === 0 &&
    !fillsTemplateSlot(graph, parent, host)
  );
}

function canReuseHostInLibrary(graph: Graph, parent: NodeId, host: NodeId): boolean {
  const { library, root, home } = graph.system;
  return (
    parent !== library &&
    ownerOf(graph, host) === parent &&
    lists(graph, parent, host) &&
    !isInTrash(graph, host) &&
    host !== root &&
    host !== home &&
    !isSpecialRootNode(graph, host) &&
    !isSystemNode(graph.system, host) &&
    !lists(graph, library, host) &&
    canList(graph, library) &&
    canChangeOwner(graph, host, library) &&
    isSimpleTextLine(graph, host) &&
    liveAssocRecords(graph, host).length === 0 &&
    !fillsTemplateSlot(graph, parent, host)
  );
}
