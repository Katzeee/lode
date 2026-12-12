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
import { ANCHOR, inlineMentions, mentionInsert, nameLength, sliceName } from "../store/text.ts";
import { nodeForWrite } from "./address.ts";
import { applied } from "./text.ts";

export type InlineMentionTarget = Readonly<{
  /** The node whose name holds the typed trigger/query range (or selected text). */
  host: NodeAddress;
  /** The outline parent listing `host`, when invoked from an outline row (enables whole-line plain-ref conversion/reuse). */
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
 * atomic command (one Undo step), matching the reference system's `S9e` / `x9e` / `Ue` / `We` /
 * `Ke` / `Vat` flows:
 *
 * - **Whole-line existing target (`Ue` / `We`)**: when `host` is a simple owned line under `parent`,
 *   its whole name matches the query after stripping `@` or `[[`, `forceInline` is not set, and
 *   `parent` does not already list `target`, replaces `host` in place with a plain reference to
 *   `target` (sending `host` to Trash and preserving `target`'s owner).
 * - **Whole-line create (`Ke` / `Vat`)**: when `host` is a simple owned line under `parent` eligible
 *   for reuse, keeps the same node ID, lists it at the end of `Library`, moves its owner to
 *   `Library`, renames it to the created name, and leaves the original slot under `parent` as a
 *   reference.
 * - **Inline path (`S9e` / `x9e(createInStash: true)`)**: creates a new node at the end of `Library`
 *   when `choice.kind === "create"`, replaces `[start, end)` with an inline mention anchor (running
 *   removed-mention cleanup if the replaced range held mentions), and sets `aliasText` when given.
 *
 * Refuses with zero writes (and zero materialization or orphan creation) when the host/target is
 * invalid, the range is out of bounds, or `expectedText` no longer matches the host's live name.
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
  if (!canCompleteInlineMention(graph, resolvedHost)) {
    return undefined;
  }
  const currentName = nameOf(graph, storedNode(resolvedHost));
  const fullLength = nameLength(currentName);
  if (
    !Number.isSafeInteger(target.start) ||
    !Number.isSafeInteger(target.end) ||
    target.start < 0 ||
    target.start > target.end ||
    target.end > fullLength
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

  const resolvedParent = target.parent === undefined ? undefined : resolveAddress(graph, target.parent);
  const wantsWholeLine =
    resolvedParent !== undefined &&
    !isProjected(resolvedParent) &&
    !isProjected(resolvedHost) &&
    options?.forceInline !== true &&
    options?.aliasText === undefined &&
    matchesWholeLine(currentName, target.start, target.end, options?.query);

  if (wantsWholeLine) {
    if (choice.kind === "existing" && canReplaceWithPlainRef(graph, resolvedParent, resolvedHost, choice.node)) {
      replaceChildWith(writer, resolvedParent, resolvedHost, choice.node);
      if (isTupleType(graph, resolvedParent) || isTupleType(graph, choice.node)) {
        syncDoneState(writer, resolvedParent);
      }
      return { kind: "plainRef", parent: resolvedParent, node: choice.node, reused: false };
    }
    if (choice.kind === "create" && canReuseHostInLibrary(graph, resolvedParent, resolvedHost)) {
      const { library } = graph.system;
      listUnder(writer, resolvedHost, library);
      setOwner(writer, resolvedHost, library);
      writer.touch(resolvedHost);
      const name = writableName(graph, resolvedHost);
      name.applyDelta(fullLength === 0 ? [{ insert: createName }] : [{ delete: fullLength }, { insert: createName }]);
      if (isTupleType(graph, resolvedParent)) {
        syncDoneState(writer, resolvedParent);
      }
      return { kind: "plainRef", parent: resolvedParent, node: resolvedHost, reused: true };
    }
  }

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

function sanitizeCreateName(raw: string): string {
  return raw.replace(/[\t\r\n]+/g, " ").trim();
}

function matchesWholeLine(
  fullName: readonly Delta<string>[],
  start: number,
  end: number,
  query: string | undefined,
): boolean {
  const length = nameLength(fullName);
  if (start !== 0 || end !== length || length === 0) {
    return false;
  }
  const raw = plainUtf16(fullName);
  if (raw.includes(ANCHOR)) {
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
    ownerOf(graph, host) === parent &&
    lists(graph, parent, host) &&
    !isInTrash(graph, host) &&
    !lists(graph, parent, target) &&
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
