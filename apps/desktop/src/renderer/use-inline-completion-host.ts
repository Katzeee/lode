// Purpose: Manages the single floating inline completion popup state (`#tag` and `@`/`[[` mention) across all outlines, scoped by owning LineEditor instance ID.

import { useCallback, useEffect, useRef, useState } from "react";
import type { NodeAddress, Workspace } from "@lode/core";
import type { SuggestionKeyboardEvent } from "@cairn/ui";
import type { InlineTrigger } from "./inline-trigger.ts";

export type InlineAnchorRect = Readonly<{ left: number; top: number; bottom: number }>;

export type InlineCompletionSession = Readonly<{
  host: NodeAddress;
  parent?: NodeAddress;
  trigger: InlineTrigger;
  anchor: InlineAnchorRect;
}>;

export type InlineCompletionAccepted = Readonly<{
  host: NodeAddress;
  caret: number;
  /** Set when whole-line `@` / `[[` replaced the row in place with a plain reference to another node. */
  replacedWith?: NodeAddress;
}>;

export type InlineCompletionHostState = Readonly<{
  editorId: symbol;
  replica: Workspace;
  session: InlineCompletionSession;
}>;

export function nextInlineCompletionHostState(
  current: InlineCompletionHostState | undefined,
  editorId: symbol,
  replica: Workspace,
  host: NodeAddress,
  parent: NodeAddress | undefined,
  trigger: InlineTrigger | undefined,
  anchor: InlineAnchorRect | undefined,
): InlineCompletionHostState | undefined {
  if (trigger === undefined || anchor === undefined) {
    return current !== undefined && current.editorId === editorId ? undefined : current;
  }
  return { editorId, replica, session: { host, parent, trigger, anchor } };
}

/** Positions a caret-anchored floating popup within viewport bounds, flipping above the caret when needed. */
export function positionInlinePopup(panel: HTMLElement, anchor: InlineAnchorRect): void {
  const margin = 8;
  const width = panel.offsetWidth || 288;
  const height = panel.offsetHeight || 200;
  const left = Math.max(margin, Math.min(anchor.left, window.innerWidth - width - margin));
  const below = anchor.bottom + 4;
  const top = below + height <= window.innerHeight - margin ? below : Math.max(margin, anchor.top - height - 4);
  panel.style.left = `${String(left)}px`;
  panel.style.top = `${String(top)}px`;
}

export function useInlineCompletionHost(activeWorkspace: Workspace | undefined) {
  const [inlineCompletion, setInlineCompletion] = useState<InlineCompletionHostState>();
  const inlineKeyHandlerRef = useRef<((event: SuggestionKeyboardEvent) => boolean) | undefined>(undefined);
  const acceptedRef = useRef<((result: InlineCompletionAccepted) => void) | undefined>(undefined);
  const dismissEditorRef = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    dismissEditorRef.current?.();
    dismissEditorRef.current = undefined;
    inlineKeyHandlerRef.current = undefined;
    setInlineCompletion(undefined);
  }, [activeWorkspace]);

  const handleInlineTrigger = useCallback(
    (
      editorId: symbol,
      replica: Workspace,
      host: NodeAddress,
      parent: NodeAddress | undefined,
      trigger: InlineTrigger | undefined,
      anchor: InlineAnchorRect | undefined,
      onAccepted: (result: InlineCompletionAccepted) => void,
      onDismissEditor?: () => void,
    ) => {
      if (trigger === undefined || anchor === undefined) {
        setInlineCompletion((current) => {
          const next = nextInlineCompletionHostState(current, editorId, replica, host, parent, trigger, anchor);
          if (next === undefined && current !== undefined) {
            dismissEditorRef.current = undefined;
            inlineKeyHandlerRef.current = undefined;
          }
          return next;
        });
        return;
      }
      acceptedRef.current = onAccepted;
      dismissEditorRef.current = onDismissEditor;
      setInlineCompletion((current) =>
        nextInlineCompletionHostState(current, editorId, replica, host, parent, trigger, anchor),
      );
    },
    [],
  );

  const clearInlineCompletion = useCallback(() => {
    dismissEditorRef.current?.();
    dismissEditorRef.current = undefined;
    inlineKeyHandlerRef.current = undefined;
    setInlineCompletion(undefined);
  }, []);

  const dismissInlineCompletion = useCallback(() => {
    const closeEditor = dismissEditorRef.current;
    dismissEditorRef.current = undefined;
    inlineKeyHandlerRef.current = undefined;
    setInlineCompletion(undefined);
    closeEditor?.();
  }, []);

  const handleInlineAccepted = useCallback((result: InlineCompletionAccepted) => {
    const closeEditor = dismissEditorRef.current;
    if (closeEditor !== undefined) {
      dismissEditorRef.current = undefined;
      inlineKeyHandlerRef.current = undefined;
      setInlineCompletion(undefined);
      closeEditor();
    }
    acceptedRef.current?.(result);
  }, []);

  return {
    inlineCompletion,
    inlineKeyHandlerRef,
    handleInlineTrigger,
    clearInlineCompletion,
    dismissInlineCompletion,
    handleInlineAccepted,
  };
}
