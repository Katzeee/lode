// Purpose: Provides the reference alias dialog and feedback-reporting block reference paste helpers.

import { useEffect, useRef, useState } from "react";
import type { NodeAddress, PasteOutlineOptions, ReferenceDestination } from "@lode/core/client";
import { Button, Dialog, TextField, toast } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import type { Translator } from "../i18n/types.ts";
import { readOutlineClipboard, type OutlineClipboard } from "./clipboard.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";

export type AliasEditTarget = Readonly<{
  parent: NodeAddress;
  node: NodeAddress;
  currentAlias: string;
  hasAlias: boolean;
}>;

type AliasDialogProps = Readonly<{
  replica: EditorWorkspace;
  target: AliasEditTarget | undefined;
  onOpenChange: (open: boolean) => void;
}>;

export function AliasDialog({ replica, target, onOpenChange }: AliasDialogProps) {
  const { t } = useI18n();
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const open = target !== undefined;

  useEffect(() => {
    if (target !== undefined) {
      setValue(target.hasAlias ? target.currentAlias : "");
      queueMicrotask(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [target]);

  const submit = () => {
    if (target === undefined) {
      return;
    }
    void replica.dispatch({ kind: "setAlias", host: target.parent, subject: target.node, alias: value.trim() });
    onOpenChange(false);
  };

  const clear = () => {
    if (target === undefined) {
      return;
    }
    void replica.dispatch({ kind: "removeAlias", host: target.parent, subject: target.node });
    onOpenChange(false);
  };

  return (
    <Dialog.Root onOpenChange={onOpenChange} open={open}>
      <Dialog.Content size="sm">
        <Dialog.Title>{t("reference.aliasDialogTitle")}</Dialog.Title>
        <Dialog.Body>
          <TextField.Root
            aria-label={t("reference.aliasDialogTitle")}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (!event.nativeEvent.isComposing && event.key === "Enter") {
                event.preventDefault();
                submit();
              }
            }}
            placeholder={t("reference.aliasPlaceholder")}
            ref={inputRef}
            value={value}
          />
        </Dialog.Body>
        <Dialog.Actions>
          {target?.hasAlias && (
            <Button onClick={clear} size="sm" variant="destructive">
              {t("reference.removeAlias")}
            </Button>
          )}
          <Button onClick={() => onOpenChange(false)} size="sm" variant="secondary">
            {t("schema.cancel")}
          </Button>
          <Button onClick={submit} size="sm">
            {t("reference.aliasSave")}
          </Button>
        </Dialog.Actions>
      </Dialog.Content>
    </Dialog.Root>
  );
}

export type PastedClipboardRow = Readonly<{
  node: NodeAddress;
  key: string;
  nameLen: number;
}>;

export async function pasteClipboardRow(
  replica: EditorWorkspace,
  item: OutlineClipboard | undefined,
  destination: ReferenceDestination,
  t: Translator,
  options?: PasteOutlineOptions,
): Promise<PastedClipboardRow | undefined> {
  const clipboard = item ?? readOutlineClipboard();
  if (clipboard === undefined) {
    toast({ title: t("reference.cannotPasteHere"), tone: "warning" });
    return undefined;
  }
  if (clipboard.source.workspace !== replica.id) {
    toast({ title: t("reference.crossWorkspaceUnsupported"), tone: "warning" });
    return undefined;
  }
  // The Paste reference command can use a single stored row from a regular copy as a reference.
  const referenceNode =
    clipboard.intent === "reference"
      ? clipboard.source.node
      : clipboard.source.nodes.length === 1
        ? clipboard.source.nodes[0]
        : undefined;
  let inserted: PastedClipboardRow | undefined;
  if (item?.intent === "copy") {
    inserted = await replica.dispatch({
      kind: "pasteOutlineRows",
      source: item.source,
      destination,
      options,
    });
  } else if (typeof referenceNode === "string") {
    const ref = await replica.dispatch({
      kind: "insertReference",
      target: { workspace: clipboard.source.workspace, node: referenceNode },
      destination,
    });
    if (ref !== undefined) {
      inserted = { node: ref.occurrence.node, key: ref.key, nameLen: ref.nameLen };
    }
  }
  if (inserted === undefined) {
    toast({ title: t("reference.cannotPasteHere"), tone: "warning" });
  }
  return inserted;
}
