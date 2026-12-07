// Purpose: Coordinates pane-level supertag picker, block reference clipboard, alias dialog, and Schema creation state with path-scoped focus restoration.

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
import { extendPath, pathKeyOf, plainText, type NodePath, type TreeRow } from "./workspace-helpers.ts";

type Options = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  closing: boolean;
  directFocus: (pathKey: string, offset: number, end?: number) => void;
  clearDraft: () => void;
}>;

export function useOutlineInteractions({ replica, root, closing, directFocus, clearDraft }: Options) {
  const { t } = useI18n();
  const [inlineTag, setInlineTag] = useState<InlineTagSession>();
  const [addTagHost, setAddTagHost] = useState<NodeAddress>();
  const [aliasTarget, setAliasTarget] = useState<AliasEditTarget>();
  const [createSupertagOpen, setCreateSupertagOpen] = useState(false);
  const inlineTagContextRef = useRef<{ path: NodePath; parent: NodeAddress; siblingIndex: number } | undefined>(
    undefined,
  );
  const dismissedTagKey = useRef<string | undefined>(undefined);
  const tagKeyHandlerRef = useRef<((event: SuggestionKeyEvent) => boolean) | undefined>(undefined);

  useEffect(() => {
    setInlineTag(undefined);
    inlineTagContextRef.current = undefined;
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
      const targetPath = extendPath(row.path.slice(0, -1), addressKey(inserted.node));
      directFocus(pathKeyOf(targetPath), plainText(replica.readNodeHeader(inserted.node).name).length);
    }
  };

  const pasteInParent = (parent: NodeAddress, parentPath: NodePath, explicit?: NodeReference) => {
    const reference = explicit ?? readReferenceClipboard();
    if (reference === undefined) {
      toast({ title: t("reference.cannotPasteHere"), tone: "warning" });
      return;
    }
    const inserted = pasteReference(replica, reference, { kind: "insert", parent }, t);
    if (inserted !== undefined) {
      clearDraft();
      const targetPath = extendPath(parentPath, addressKey(inserted.node));
      directFocus(pathKeyOf(targetPath), plainText(replica.readNodeHeader(inserted.node).name).length);
    }
  };

  const handleTagTrigger = (row: TreeRow, trigger: TagTrigger | undefined, anchor?: TagAnchorRect) => {
    const host = row.line.node;
    const hostPrefix = `${row.key}:`;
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
    const unfilteredIndex = replica
      .readOutline(row.line.parent)
      .rows.findIndex((entry) => sameAddress(entry.node, host));
    inlineTagContextRef.current = {
      path: row.path,
      parent: row.line.parent,
      siblingIndex: unfilteredIndex >= 0 ? unfilteredIndex : row.siblingIndex,
    };
    setInlineTag({ host, trigger, anchor });
  };

  const handleTagAccepted = (host: NodeAddress, caret: number) => {
    const previous = inlineTagContextRef.current;
    inlineTagContextRef.current = undefined;
    dismissedTagKey.current = undefined;
    setInlineTag(undefined);
    if (previous !== undefined) {
      if (isProjected(host)) {
        const updated = replica.readOutline(previous.parent).rows[previous.siblingIndex];
        if (updated !== undefined) {
          directFocus(pathKeyOf(extendPath(previous.path.slice(0, -1), addressKey(updated.node))), caret);
          return;
        }
      }
      directFocus(pathKeyOf(previous.path), caret);
      return;
    }
    directFocus(addressKey(host), caret);
  };

  const dismissInlineTag = () => {
    if (inlineTag !== undefined) {
      const prefix =
        inlineTagContextRef.current !== undefined
          ? pathKeyOf(inlineTagContextRef.current.path)
          : addressKey(inlineTag.host);
      dismissedTagKey.current = `${prefix}:${String(inlineTag.trigger.start)}`;
    }
    inlineTagContextRef.current = undefined;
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
