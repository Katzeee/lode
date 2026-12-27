// Purpose: Manages the single floating inline completion popup state (`#tag` and `@`/`[[` mention) across all outlines, scoped by owning LineEditor instance ID.

import { useCallback, useEffect, useRef, useState } from "react";
import { sameAddress, type NodeAddress } from "@lode/core/client";
import type { SuggestionKeyboardEvent } from "@cairn/ui";
import type { EditorWorkspace } from "./editor-workspace.ts";
import type { InlineTrigger } from "./inline-trigger.ts";

export type InlineAnchorRect = Readonly<{ left: number; top: number; bottom: number }>;

export type InlineCompletionSession = Readonly<{
  host: NodeAddress;
  hostKey?: string;
  parent?: NodeAddress;
  trigger: InlineTrigger;
  anchor: InlineAnchorRect;
}>;

export type InlineCompletionAccepted = Readonly<{
  host: NodeAddress;
  caret: number;
  /** Set when whole-line `@` / `[[` replaced the row in place with a plain reference to another node. */
  replacedWith?: NodeAddress;
  replacedWithKey?: string;
  /** Set when completing on a projected node materialized a concrete stored host. */
  resolvedHost?: NodeAddress;
}>;

export type InlineCompletionHostState = Readonly<{
  sessionId: symbol;
  editorId: symbol;
  replica: EditorWorkspace;
  session: InlineCompletionSession;
}>;

export type InlineCompletionCallbacks = Readonly<{
  sessionId: symbol;
  editorId: symbol;
  onAccepted: (result: InlineCompletionAccepted) => void;
  onDismissEditor?: () => void;
}>;

export function nextInlineCompletionHostState(
  current: InlineCompletionHostState | undefined,
  editorId: symbol,
  replica: EditorWorkspace,
  host: NodeAddress,
  parent: NodeAddress | undefined,
  trigger: InlineTrigger | undefined,
  anchor: InlineAnchorRect | undefined,
  hostKey?: string,
): InlineCompletionHostState | undefined {
  if (trigger === undefined || anchor === undefined) {
    return current !== undefined && current.editorId === editorId ? undefined : current;
  }
  const sameSession =
    current !== undefined &&
    current.editorId === editorId &&
    current.replica === replica &&
    sameAddress(current.session.host, host) &&
    current.session.trigger.kind === trigger.kind &&
    current.session.trigger.start === trigger.start;
  const sessionId = sameSession ? current.sessionId : Symbol("inline-completion-session");
  return {
    sessionId,
    editorId,
    replica,
    session: { host, ...(hostKey !== undefined ? { hostKey } : {}), parent, trigger, anchor },
  };
}

/**
 * Pure session-identity guard for inline completion accept/dismiss callbacks.
 * Mirrors the reference system's `chooseResult` callback identity check: stale sessions can never
 * close a newer editor's popup or invoke another editor's accept handler.
 */
export function claimInlineCompletionSession(
  active: InlineCompletionCallbacks | undefined,
  sessionId?: symbol,
): InlineCompletionCallbacks | undefined {
  return active === undefined || (sessionId !== undefined && active.sessionId !== sessionId) ? undefined : active;
}

const INLINE_POPUP_DEFAULT_MAX_HEIGHT = 288;

/**
 * Positions a caret-anchored floating popup within viewport bounds, deciding above-vs-below placement
 * from the popup's max height (rather than its fluctuating current item count) so typing never flips
 * the popup back and forth across the caret.
 */
export function positionInlinePopup(panel: HTMLElement, anchor: InlineAnchorRect): void {
  const margin = 8;
  const width = panel.offsetWidth || 288;
  const height = panel.offsetHeight || 200;
  const computedMaxHeight = Number.parseFloat(getComputedStyle(panel).maxHeight);
  const flipHeight =
    Number.isFinite(computedMaxHeight) && computedMaxHeight > 0
      ? Math.max(height, computedMaxHeight)
      : Math.max(height, INLINE_POPUP_DEFAULT_MAX_HEIGHT);
  const left = Math.max(margin, Math.min(anchor.left, window.innerWidth - width - margin));
  const below = anchor.bottom + 4;
  const fitsBelow = below + flipHeight <= window.innerHeight - margin;
  const spaceAbove = anchor.top - 4 - margin;
  const spaceBelow = window.innerHeight - margin - below;
  const placeBelow = fitsBelow || spaceBelow >= spaceAbove;
  const top = placeBelow ? below : Math.max(margin, anchor.top - height - 4);
  panel.style.left = `${String(left)}px`;
  panel.style.top = `${String(top)}px`;
}

export function useInlineCompletionHost(activeWorkspace: EditorWorkspace | undefined) {
  const [inlineCompletion, setInlineCompletion] = useState<InlineCompletionHostState>();
  const hostStateRef = useRef<InlineCompletionHostState | undefined>(undefined);
  const activeSessionRef = useRef<InlineCompletionCallbacks | undefined>(undefined);
  const inlineKeyHandlerRef = useRef<((event: SuggestionKeyboardEvent) => boolean) | undefined>(undefined);

  useEffect(() => {
    const active = activeSessionRef.current;
    activeSessionRef.current = undefined;
    hostStateRef.current = undefined;
    inlineKeyHandlerRef.current = undefined;
    setInlineCompletion(undefined);
    active?.onDismissEditor?.();
  }, [activeWorkspace]);

  const handleInlineTrigger = useCallback(
    (
      editorId: symbol,
      replica: EditorWorkspace,
      host: NodeAddress,
      parent: NodeAddress | undefined,
      trigger: InlineTrigger | undefined,
      anchor: InlineAnchorRect | undefined,
      onAccepted: (result: InlineCompletionAccepted) => void,
      onDismissEditor?: () => void,
      hostKey?: string,
    ) => {
      const prev = hostStateRef.current;
      const next = nextInlineCompletionHostState(prev, editorId, replica, host, parent, trigger, anchor, hostKey);
      hostStateRef.current = next;
      if (next === undefined) {
        if (prev !== undefined) {
          activeSessionRef.current = undefined;
          inlineKeyHandlerRef.current = undefined;
        }
      } else if (next.editorId === editorId) {
        activeSessionRef.current = {
          sessionId: next.sessionId,
          editorId,
          onAccepted,
          onDismissEditor,
        };
      }
      setInlineCompletion(next);
    },
    [],
  );

  const clearInlineCompletion = useCallback(() => {
    const active = activeSessionRef.current;
    activeSessionRef.current = undefined;
    hostStateRef.current = undefined;
    inlineKeyHandlerRef.current = undefined;
    setInlineCompletion(undefined);
    active?.onDismissEditor?.();
  }, []);

  const dismissInlineCompletion = useCallback((sessionId?: symbol) => {
    const claimed = claimInlineCompletionSession(activeSessionRef.current, sessionId);
    if (claimed === undefined) {
      return;
    }
    activeSessionRef.current = undefined;
    hostStateRef.current = undefined;
    inlineKeyHandlerRef.current = undefined;
    setInlineCompletion(undefined);
    claimed.onDismissEditor?.();
  }, []);

  const handleInlineAccepted = useCallback((result: InlineCompletionAccepted, sessionId?: symbol) => {
    const claimed = claimInlineCompletionSession(activeSessionRef.current, sessionId);
    if (claimed === undefined) {
      return;
    }
    activeSessionRef.current = undefined;
    hostStateRef.current = undefined;
    inlineKeyHandlerRef.current = undefined;
    setInlineCompletion(undefined);
    claimed.onDismissEditor?.();
    claimed.onAccepted(result);
  }, []);

  const isInlineSessionActive = useCallback(
    (sessionId: symbol) => activeSessionRef.current?.sessionId === sessionId,
    [],
  );

  return {
    inlineCompletion,
    inlineKeyHandlerRef,
    handleInlineTrigger,
    clearInlineCompletion,
    dismissInlineCompletion,
    handleInlineAccepted,
    isInlineSessionActive,
  };
}
