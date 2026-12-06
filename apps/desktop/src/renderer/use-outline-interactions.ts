// Purpose: Coordinates outline supertag picker, block reference clipboard, alias dialog, and Schema creation state.

import { useEffect, useRef, useState } from "react";
import { addressKey, isProjected, sameAddress, type NodeAddress, type NodeReference, type Workspace } from "@lode/core";
import { toast } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { readReferenceClipboard, writeReferenceClipboard } from "./clipboard.ts";
import { matchCommand } from "./keybindings.ts";
import type { CopyReferencePayload } from "./line-editor.tsx";
import type { RowInteractionHandlers } from "./outline-row.tsx";
import { pasteReference, type AliasEditTarget } from "./reference-dialogs.tsx";
import type { InlineTagSession, SuggestionKeyEvent, TagAnchorRect } from "./tag-picker.tsx";
import type { TagTrigger } from "./tag-trigger.ts";
import { plainText, type TreeRow } from "./workspace-helpers.ts";

type Options = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  closing: boolean;
  visible: readonly TreeRow[];
  directFocus: (node: NodeAddress, offset: number, end?: number) => void;
  clearDraft: () => void;
}>;

export function useOutlineInteractions({ replica, root, closing, visible, directFocus, clearDraft }: Options) {
  const { t } = useI18n();
  const [inlineTag, setInlineTag] = useState<InlineTagSession>();
  const [addTagHost, setAddTagHost] = useState<NodeAddress>();
  const [aliasTarget, setAliasTarget] = useState<AliasEditTarget>();
  const [createSupertagOpen, setCreateSupertagOpen] = useState(false);
  const dismissedTagKey = useRef<string | undefined>(undefined);
  const tagKeyHandlerRef = useRef<((event: SuggestionKeyEvent) => boolean) | undefined>(undefined);

  useEffect(() => {
    setInlineTag(undefined);
    dismissedTagKey.current = undefined;
  }, [replica, root]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (closing || event.defaultPrevented || event.isComposing) {
        return;
      }
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target !== null && (target.matches("input, textarea") || target.closest('[role="dialog"]') !== null)) {
        return;
      }
      const command = matchCommand(event, "outline");
      if (command === "outline.undo" || command === "outline.redo") {
        event.preventDefault();
        if (command === "outline.undo") {
          replica.undo();
        } else {
          replica.redo();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closing, replica]);

  const copyReference = (node: NodeAddress, label: string, writeOs: boolean): CopyReferencePayload | undefined => {
    if (isProjected(node)) {
      return undefined;
    }
    const payload: CopyReferencePayload = { reference: { workspace: replica.id, node }, label };
    if (writeOs) {
      writeReferenceClipboard(payload.reference, payload.label);
    }
    toast({ title: t("reference.copiedToast") });
    return payload;
  };

  const pasteAtRow = (row: TreeRow, explicit?: NodeReference) => {
    const reference = explicit ?? readReferenceClipboard();
    if (reference === undefined) {
      toast({ title: t("reference.cannotPasteHere"), tone: "warning" });
      return;
    }
    const inserted = pasteReference(replica, reference, { kind: "atRow", row: row.line }, t);
    if (inserted !== undefined) {
      directFocus(inserted.node, plainText(replica.readNodeHeader(inserted.node).name).length);
    }
  };

  const pasteInParent = (parent: NodeAddress, explicit?: NodeReference) => {
    const reference = explicit ?? readReferenceClipboard();
    if (reference === undefined) {
      toast({ title: t("reference.cannotPasteHere"), tone: "warning" });
      return;
    }
    const inserted = pasteReference(replica, reference, { kind: "insert", parent }, t);
    if (inserted !== undefined) {
      clearDraft();
      directFocus(inserted.node, plainText(replica.readNodeHeader(inserted.node).name).length);
    }
  };

  const handleTagTrigger = (host: NodeAddress, trigger: TagTrigger | undefined, anchor?: TagAnchorRect) => {
    const hostPrefix = `${addressKey(host)}:`;
    if (trigger === undefined || anchor === undefined) {
      if (dismissedTagKey.current?.startsWith(hostPrefix)) {
        dismissedTagKey.current = undefined;
      }
      setInlineTag((current) => (current !== undefined && sameAddress(current.host, host) ? undefined : current));
      return;
    }
    const key = `${hostPrefix}${String(trigger.start)}`;
    if (dismissedTagKey.current === key) {
      return;
    }
    setInlineTag({ host, trigger, anchor });
  };

  const handleTagAccepted = (host: NodeAddress, caret: number) => {
    const previousRow = visible.find((row) => sameAddress(row.line.node, host));
    dismissedTagKey.current = undefined;
    setInlineTag(undefined);
    if (isProjected(host) && previousRow !== undefined) {
      const updated = replica.readOutline(previousRow.line.parent).rows[previousRow.siblingIndex];
      if (updated !== undefined) {
        directFocus(updated.node, caret);
        return;
      }
    }
    directFocus(host, caret);
  };

  const dismissInlineTag = () => {
    if (inlineTag !== undefined) {
      dismissedTagKey.current = `${addressKey(inlineTag.host)}:${String(inlineTag.trigger.start)}`;
    }
    setInlineTag(undefined);
  };

  const rowInteractions: RowInteractionHandlers = {
    onKeyIntercept: (event) => tagKeyHandlerRef.current?.(event) ?? false,
    onTagTrigger: handleTagTrigger,
    onOpenAddTag: (host) => setAddTagHost(host),
    onCopyReference: copyReference,
    onPasteReferenceAtRow: pasteAtRow,
    onOpenAlias: (target) => setAliasTarget(target),
  };

  return {
    inlineTag,
    addTagHost,
    setAddTagHost,
    aliasTarget,
    setAliasTarget,
    createSupertagOpen,
    setCreateSupertagOpen,
    tagKeyHandlerRef,
    copyReference,
    pasteInParent,
    handleTagAccepted,
    dismissInlineTag,
    rowInteractions,
  };
}
