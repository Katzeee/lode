// Purpose: Renders the self-subscribing non-blocking field validation warning/error indicator beside a tuple value.

import { addressKey, type FieldValidationResult, type NodeAddress, type Workspace } from "@lode/core";
import { Icon, Text, Tooltip } from "@cairn/ui";
import { AlertTriangle, CircleAlert } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { formatValidationMessage } from "./field-helpers.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";

type FieldValidationBadgeProps = Readonly<{
  replica: Workspace;
  tupleAddress: NodeAddress;
  suppressed?: boolean;
}>;

function sameValidation(a: FieldValidationResult | undefined, b: FieldValidationResult | undefined): boolean {
  return (
    a === b ||
    (a !== undefined &&
      b !== undefined &&
      a.severity === b.severity &&
      a.code === b.code &&
      a.min === b.min &&
      a.max === b.max)
  );
}

export function FieldValidationBadge({ replica, tupleAddress, suppressed = false }: FieldValidationBadgeProps) {
  const { t } = useI18n();
  const validation = useWorkspaceRead(
    replica,
    () => (suppressed ? undefined : replica.validateFieldValue(tupleAddress)),
    [addressKey(tupleAddress), suppressed],
    sameValidation,
  );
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
