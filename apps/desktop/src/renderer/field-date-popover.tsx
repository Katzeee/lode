// Purpose: Renders the interactive date-picker popover used by date-typed field value controls.

import { useState } from "react";
import type { NodeAddress } from "@lode/core/client";
import { Button, Flex, Icon, IconButton, Popover, Text, TextField } from "@cairn/ui";
import { Calendar } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { todayIsoDate } from "./journal-format.ts";

type FieldDatePopoverProps = Readonly<{
  replica: EditorWorkspace;
  tupleAddress: NodeAddress;
  firstValueNode: NodeAddress | undefined;
  currentIso: string;
  hasValues: boolean;
  placeholder: string;
  closing: boolean;
  onClose?: () => void;
}>;

export function FieldDatePopover({
  replica,
  tupleAddress,
  firstValueNode,
  currentIso,
  hasValues,
  placeholder,
  closing,
  onClose,
}: FieldDatePopoverProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  const applyDate = (nextIso: string) => {
    setOpen(false);
    onClose?.();
    if (nextIso === "") {
      if (firstValueNode !== undefined) {
        void replica.dispatch({ kind: "setDateValue", address: firstValueNode, isoDate: "" });
      }
      return;
    }
    if (firstValueNode !== undefined) {
      void replica.dispatch({ kind: "setDateValue", address: firstValueNode, isoDate: nextIso });
      return;
    }
    void replica.dispatch({ kind: "create", parent: tupleAddress }).then((created) => {
      if (created !== undefined) {
        void replica.dispatch({ kind: "setDateValue", address: created.node, isoDate: nextIso });
      }
    });
  };

  return (
    <Popover.Root
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          onClose?.();
        }
      }}
      open={open}
    >
      <Popover.Trigger>
        {hasValues ? (
          <IconButton aria-label={t("field.pickDate")} disabled={closing} size="sm" variant="ghost">
            <Icon glyph={Calendar} size="xs" />
          </IconButton>
        ) : (
          <Button disabled={closing} size="sm" variant="ghost">
            <Icon glyph={Calendar} size="xs" />
            <Text size="label" tone="subtle">
              {placeholder}
            </Text>
          </Button>
        )}
      </Popover.Trigger>
      <Popover.Content align="start">
        <Flex direction="column" gap="2">
          <TextField.Root
            aria-label={t("field.pickDate")}
            onChange={(event) => applyDate(event.target.value)}
            size="sm"
            type="date"
            value={currentIso}
          />
          <Flex gap="1" justify="between">
            <Button onClick={() => applyDate(todayIsoDate())} size="sm" variant="secondary">
              {t("journal.today")}
            </Button>
            {currentIso !== "" && (
              <Button onClick={() => applyDate("")} size="sm" variant="ghost">
                {t("field.clearDate")}
              </Button>
            )}
          </Flex>
        </Flex>
      </Popover.Content>
    </Popover.Root>
  );
}
