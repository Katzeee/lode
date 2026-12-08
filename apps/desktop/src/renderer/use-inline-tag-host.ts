// Purpose: Manages the single floating inline `#tag` completion popup state across all outlines in the window.

import { useCallback, useEffect, useRef, useState } from "react";
import { addressKey, sameAddress, type NodeAddress, type Workspace } from "@lode/core";
import type { InlineTagSession, SuggestionKeyEvent, TagAnchorRect } from "./tag-picker.tsx";
import type { TagTrigger } from "./tag-trigger.ts";

export function useInlineTagHost(activeWorkspace: Workspace | undefined) {
  const [inlineTag, setInlineTag] = useState<Readonly<{ replica: Workspace; session: InlineTagSession }>>();
  const dismissedTagKey = useRef<string | undefined>(undefined);
  const tagKeyHandlerRef = useRef<((event: SuggestionKeyEvent) => boolean) | undefined>(undefined);
  const tagAcceptedRef = useRef<((host: NodeAddress, caret: number) => void) | undefined>(undefined);

  useEffect(() => {
    setInlineTag(undefined);
    dismissedTagKey.current = undefined;
  }, [activeWorkspace]);

  const handleTagTrigger = useCallback(
    (
      replica: Workspace,
      host: NodeAddress,
      trigger: TagTrigger | undefined,
      anchor: TagAnchorRect | undefined,
      onAccepted: (host: NodeAddress, caret: number) => void,
    ) => {
      const hostPrefix = `${replica.id}:${addressKey(host)}:`;
      if (trigger === undefined || anchor === undefined) {
        if (dismissedTagKey.current?.startsWith(hostPrefix)) {
          dismissedTagKey.current = undefined;
        }
        setInlineTag((current) =>
          current !== undefined && current.replica === replica && sameAddress(current.session.host, host)
            ? undefined
            : current,
        );
        return;
      }
      const key = `${hostPrefix}${String(trigger.start)}`;
      if (dismissedTagKey.current === key) {
        return;
      }
      tagAcceptedRef.current = onAccepted;
      setInlineTag({ replica, session: { host, trigger, anchor } });
    },
    [],
  );

  const clearInlineTag = useCallback(() => {
    setInlineTag(undefined);
    dismissedTagKey.current = undefined;
  }, []);

  const dismissInlineTag = useCallback(() => {
    if (inlineTag !== undefined) {
      dismissedTagKey.current = `${inlineTag.replica.id}:${addressKey(inlineTag.session.host)}:${String(inlineTag.session.trigger.start)}`;
    }
    setInlineTag(undefined);
  }, [inlineTag]);

  const handleTagAccepted = useCallback((host: NodeAddress, caret: number) => {
    dismissedTagKey.current = undefined;
    setInlineTag(undefined);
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
