// Purpose: Renders the non-blocking field validation warning/error indicator beside a tuple value.

import type { NodeAddress, Workspace } from "@lode/core";
import { Icon, Text, Tooltip } from "@cairn/ui";
import { AlertTriangle, CircleAlert } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { formatValidationMessage } from "./field-helpers.ts";

type FieldValidationBadgeProps = Readonly<{
  replica: Workspace;
  tupleAddress: NodeAddress;
  suppressed?: boolean;
}>;

export function FieldValidationBadge({ replica, tupleAddress, suppressed = false }: FieldValidationBadgeProps) {
  const { t } = useI18n();
  if (suppressed) {
    return null;
  }
  const validation = replica.validateFieldValue(tupleAddress);
  if (validation === undefined) {
    return null;
  }
  const message = formatValidationMessage(validation, t);
  const glyph = validation.severity === "error" ? CircleAlert : AlertTriangle;
  const tone = validation.severity === "error" ? "danger" : "warning";
  return (
    <Tooltip content={message}>
      <Text aria-label={message} as="span" role="status" size="caption" tone={tone}>
        <Icon glyph={glyph} size="xs" />
      </Text>
    </Tooltip>
  );
}
