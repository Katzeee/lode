// Purpose: Resolves in-flight `@` / `[[` mention acceptance authoritatively and commits detached mentions while preserving subsequent editor input.

import {
  completeInlineMention,
  hasJapaneseKanjiReader,
  type InlineMentionChoice,
  type NodeAddress,
  type Workspace,
} from "@lode/core";
import type { SearchResult } from "@lode/daemon/protocol";
import { matchesLiveInlineTrigger, runsAsUtf16, type InlineTrigger } from "./inline-trigger.ts";
import { workspaceHasHanText } from "./japanese-reader.ts";
import { isLocalMentionReadingsMissing, MENTION_LIMIT } from "./mention-picker-data.ts";
import type { InlineCompletionAccepted } from "./use-inline-completion-host.ts";
import { runsTextLength } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export type AuthoritativeMentionOptions = Readonly<{
  sessions: Pick<WorkspaceSessions, "searchMentions">;
  replica: Workspace;
  host: NodeAddress;
  parent: NodeAddress | undefined;
  query: string;
  signal: AbortSignal;
  ensureKanjiReader: () => Promise<boolean>;
  /** Shared in-flight query result/promise from the popup so Enter reuses the same request. */
  initialResult?: SearchResult | Promise<SearchResult>;
  retryDelayMs?: number;
  maxAttempts?: number;
}>;

/**
 * Resolves an untouched in-flight plain `Enter`/`Tab` authoritatively via the Daemon SQLite index,
 * reusing any active popup request and falling back to the local replica only on `unavailable`
 * (after ensuring Japanese Kanji readings when the workspace contains Han text).
 */
export async function resolveAuthoritativeMentionChoice(
  options: AuthoritativeMentionOptions,
): Promise<InlineMentionChoice | undefined> {
  const {
    sessions,
    replica,
    host,
    parent,
    query,
    signal,
    ensureKanjiReader,
    initialResult,
    retryDelayMs = 50,
    maxAttempts = 30,
  } = options;
  const trimmed = query.trim();
  if (trimmed === "" || signal.aborted) {
    return undefined;
  }
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const result =
      attempt === 0 && initialResult !== undefined
        ? await initialResult
        : await sessions.searchMentions(replica.id, host, query, { parent, limit: MENTION_LIMIT, signal });
    if (signal.aborted) {
      return undefined;
    }
    if (result.status === "ready" && result.kind === "mentions") {
      const first = result.entries.find((entry) => replica.canMentionFromText(host, entry.node, parent));
      if (first !== undefined) {
        return { kind: "existing", node: first.node };
      }
      return result.canCreate ? { kind: "create", name: trimmed } : undefined;
    }
    if (result.status === "rebuilding" || result.status === "notCaughtUp") {
      await sleepAbortable(retryDelayMs, signal);
      if (signal.aborted) {
        return undefined;
      }
      continue;
    }
    const needsKanji = isLocalMentionReadingsMissing(replica);
    if (needsKanji) {
      await ensureKanjiReader();
      if (signal.aborted) {
        return undefined;
      }
    }
    const fresh = replica.readLocalInlineMentionSuggestions(host, query, MENTION_LIMIT, parent);
    const first = fresh.entries[0];
    if (first !== undefined) {
      return { kind: "existing", node: first.node };
    }
    if ((needsKanji || workspaceHasHanText(replica)) && !hasJapaneseKanjiReader()) {
      return undefined;
    }
    return fresh.canCreate ? { kind: "create", name: trimmed } : undefined;
  }
  return undefined;
}

export type DetachedMentionCommitOptions = Readonly<{
  sessions: Pick<WorkspaceSessions, "searchMentions">;
  replica: Workspace;
  host: NodeAddress;
  parent: NodeAddress | undefined;
  trigger: InlineTrigger;
  forceInline: boolean;
  ensureKanjiReader: () => Promise<boolean>;
  initialResult?: SearchResult | Promise<SearchResult>;
  onCommitted?: (result: InlineCompletionAccepted) => void;
  retryDelayMs?: number;
  maxAttempts?: number;
}>;

/**
 * Executes a consumed plain `Enter`/`Tab` acceptance independently of popup mount state so
 * characters typed immediately after `Enter` (e.g. `Meet @Ali` + Enter + `!`) stay intact as
 * `Meet [Alice]!`, while edits that alter or delete `@Ali` safely refuse with zero writes.
 */
export async function commitDetachedMentionAcceptance(
  options: DetachedMentionCommitOptions,
): Promise<InlineCompletionAccepted | undefined> {
  const {
    sessions,
    replica,
    host,
    parent,
    trigger,
    forceInline,
    ensureKanjiReader,
    initialResult,
    onCommitted,
    retryDelayMs,
    maxAttempts,
  } = options;
  const trailingBeforeCommit = Math.max(0, runsAsUtf16(replica.readNodeHeader(host).name).length - trigger.end);
  const controller = new AbortController();
  const choice = await resolveAuthoritativeMentionChoice({
    sessions,
    replica,
    host,
    parent,
    query: trigger.query,
    signal: controller.signal,
    ensureKanjiReader,
    initialResult,
    retryDelayMs,
    maxAttempts,
  });
  if (choice === undefined) {
    return undefined;
  }
  const liveName = replica.readNodeHeader(host).name;
  if (!matchesLiveInlineTrigger(liveName, trigger)) {
    return undefined;
  }
  const typedAfterEnter = Math.max(0, runsAsUtf16(liveName).length - trigger.end - trailingBeforeCommit);
  const completed = replica.execute(
    completeInlineMention,
    {
      host,
      parent,
      start: trigger.start,
      end: trigger.end,
      expectedText: `${trigger.prefix}${trigger.query}`,
    },
    choice,
    { query: trigger.query, forceInline },
  );
  if (completed === undefined) {
    return undefined;
  }
  const accepted: InlineCompletionAccepted =
    completed.kind === "inline"
      ? { host: completed.host, caret: completed.caret + typedAfterEnter }
      : {
          host,
          caret: runsTextLength(replica.readNodeHeader(completed.node).name),
          replacedWith: completed.reused ? undefined : completed.node,
        };
  onCommitted?.(accepted);
  return accepted;
}
