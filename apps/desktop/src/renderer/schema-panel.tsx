// Purpose: Provides the Schema dialog for creating a new supertag.

import { useEffect, useRef, useState } from "react";
import type { NodeId } from "@lode/core/client";
import { Button, Dialog, Icon, TextField } from "@cairn/ui";
import { Hash } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";

type CreateSupertagDialogProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  replica: EditorWorkspace;
  onCreated: (node: NodeId, nameLength: number) => void;
}>;

export function CreateSupertagDialog({ open, onOpenChange, replica, onCreated }: CreateSupertagDialogProps) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setName("");
      queueMicrotask(() => inputRef.current?.focus());
    }
  }, [open]);

  const submit = () => {
    const trimmed = name.trim();
    if (trimmed === "") {
      return;
    }
    onOpenChange(false);
    void replica.dispatch({ kind: "createSupertag", name: trimmed }).then((created) => {
      if (created !== undefined) {
        onCreated(created, trimmed.length);
      }
    });
  };

  return (
    <Dialog.Root onOpenChange={onOpenChange} open={open}>
      <Dialog.Content size="sm">
        <Dialog.Title>{t("schema.newSupertagTitle")}</Dialog.Title>
        <Dialog.Body>
          <TextField.Root
            aria-label={t("schema.newSupertagTitle")}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (!event.nativeEvent.isComposing && event.key === "Enter") {
                event.preventDefault();
                submit();
              }
            }}
            placeholder={t("schema.newSupertagPlaceholder")}
            ref={inputRef}
            value={name}
          >
            <TextField.Slot>
              <Icon glyph={Hash} size="sm" />
            </TextField.Slot>
          </TextField.Root>
        </Dialog.Body>
        <Dialog.Actions>
          <Button onClick={() => onOpenChange(false)} size="sm" variant="secondary">
            {t("schema.cancel")}
          </Button>
          <Button disabled={name.trim() === ""} onClick={submit} size="sm">
            {t("schema.create")}
          </Button>
        </Dialog.Actions>
      </Dialog.Content>
    </Dialog.Root>
  );
}
