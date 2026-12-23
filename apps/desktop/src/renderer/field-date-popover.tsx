// Purpose: Renders the interactive date-picker popover used by date-typed field value controls.

import { useState } from "react";
import { addressKey, create, setDateValue, type NodeAddress, type Workspace } from "@lode/core";
import { Button, Flex, Icon, IconButton, Popover, Text, TextField } from "@cairn/ui";
import { Calendar } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { extractTupleDateIso } from "./field-helpers.ts";
import { todayIsoDate } from "./journal-format.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";

type FieldDatePopoverProps = Readonly<{
  replica: Workspace;
  tupleAddress: NodeAddress;
  hasValues: boolean;
  placeholder: string;
  closing: boolean;
  onClose?: () => void;
}>;

export function FieldDatePopover({
  replica,
  tupleAddress,
  hasValues,
  placeholder,
  closing,
  onClose,
}: FieldDatePopoverProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const currentIso = useWorkspaceRead(replica, () => (open ? extractTupleDateIso(replica, tupleAddress) : ""), [
    open,
    addressKey(tupleAddress),
  ]);

  const applyDate = (nextIso: string) => {
    const firstRow = replica.readOutline(tupleAddress).rows[0];
    if (nextIso === "") {
      if (firstRow !== undefined) {
        replica.execute(setDateValue, firstRow.node, "");
      }
      setOpen(false);
      onClose?.();
      return;
    }
    const target = firstRow?.node ?? replica.execute(create, tupleAddress);
    if (target !== undefined) {
      replica.execute(setDateValue, target, nextIso);
    }
    setOpen(false);
    onClose?.();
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
