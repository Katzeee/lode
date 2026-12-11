// Purpose: Manages the single floating inline `#tag` completion popup state across all outlines, scoped by owning LineEditor instance ID.

import { useCallback, useEffect, useRef, useState } from "react";
import type { NodeAddress, Workspace } from "@lode/core";
import type { InlineTagSession, SuggestionKeyEvent, TagAnchorRect } from "./tag-picker.tsx";
import type { TagTrigger } from "./tag-trigger.ts";

export type InlineTagHostState = Readonly<{
  editorId: symbol;
  replica: Workspace;
  session: InlineTagSession;
}>;

export function nextInlineTagHostState(
  current: InlineTagHostState | undefined,
  editorId: symbol,
  replica: Workspace,
  host: NodeAddress,
  trigger: TagTrigger | undefined,
  anchor: TagAnchorRect | undefined,
): InlineTagHostState | undefined {
  if (trigger === undefined || anchor === undefined) {
    return current !== undefined && current.editorId === editorId ? undefined : current;
  }
  return { editorId, replica, session: { host, trigger, anchor } };
}

export function useInlineTagHost(activeWorkspace: Workspace | undefined) {
  const [inlineTag, setInlineTag] = useState<InlineTagHostState>();
  const tagKeyHandlerRef = useRef<((event: SuggestionKeyEvent) => boolean) | undefined>(undefined);
  const tagAcceptedRef = useRef<((host: NodeAddress, caret: number) => void) | undefined>(undefined);
  const dismissEditorRef = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    dismissEditorRef.current?.();
    dismissEditorRef.current = undefined;
    setInlineTag(undefined);
  }, [activeWorkspace]);

  const handleTagTrigger = useCallback(
    (
      editorId: symbol,
      replica: Workspace,
      host: NodeAddress,
      trigger: TagTrigger | undefined,
      anchor: TagAnchorRect | undefined,
      onAccepted: (host: NodeAddress, caret: number) => void,
      onDismissEditor?: () => void,
    ) => {
      if (trigger === undefined || anchor === undefined) {
        setInlineTag((current) => {
          const next = nextInlineTagHostState(current, editorId, replica, host, trigger, anchor);
          if (next === undefined && current !== undefined) {
            dismissEditorRef.current = undefined;
          }
          return next;
        });
        return;
      }
      tagAcceptedRef.current = onAccepted;
      dismissEditorRef.current = onDismissEditor;
      setInlineTag((current) => nextInlineTagHostState(current, editorId, replica, host, trigger, anchor));
    },
    [],
  );

  const clearInlineTag = useCallback(() => {
    dismissEditorRef.current?.();
    dismissEditorRef.current = undefined;
    setInlineTag(undefined);
  }, []);

  const dismissInlineTag = useCallback(() => {
    const closeEditor = dismissEditorRef.current;
    dismissEditorRef.current = undefined;
    setInlineTag(undefined);
    closeEditor?.();
  }, []);

  const handleTagAccepted = useCallback((host: NodeAddress, caret: number) => {
    const closeEditor = dismissEditorRef.current;
    dismissEditorRef.current = undefined;
    setInlineTag(undefined);
    closeEditor?.();
    tagAcceptedRef.current?.(host, caret);
  }, []);

  return {
    inlineTag,
    tagKeyHandlerRef,
    handleTagTrigger,
    clearInlineTag,
    dismissInlineTag,
    handleTagAccepted,
  };
}
