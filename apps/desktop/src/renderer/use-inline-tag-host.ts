// Purpose: Manages the single floating inline `#tag` completion popup state across all outlines in the window.

import { useCallback, useEffect, useRef, useState } from "react";
import { sameAddress, type NodeAddress, type Workspace } from "@lode/core";
import type { InlineTagSession, SuggestionKeyEvent, TagAnchorRect } from "./tag-picker.tsx";
import type { TagTrigger } from "./tag-trigger.ts";

export function useInlineTagHost(activeWorkspace: Workspace | undefined) {
  const [inlineTag, setInlineTag] = useState<Readonly<{ replica: Workspace; session: InlineTagSession }>>();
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
      replica: Workspace,
      host: NodeAddress,
      trigger: TagTrigger | undefined,
      anchor: TagAnchorRect | undefined,
      onAccepted: (host: NodeAddress, caret: number) => void,
      onDismissEditor?: () => void,
    ) => {
      if (trigger === undefined || anchor === undefined) {
        setInlineTag((current) => {
          if (current !== undefined && current.replica === replica && sameAddress(current.session.host, host)) {
            dismissEditorRef.current = undefined;
            return undefined;
          }
          return current;
        });
        return;
      }
      tagAcceptedRef.current = onAccepted;
      dismissEditorRef.current = onDismissEditor;
      setInlineTag({ replica, session: { host, trigger, anchor } });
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
