// Purpose: Renders the self-subscribing non-blocking field validation warning/error indicator beside a tuple value.

import { useMemo } from "react";
import { addressKey, type NodeAddress } from "@lode/core/client";
import { Icon, Text, Tooltip } from "@cairn/ui";
import { AlertTriangle, CircleAlert } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { formatValidationMessage } from "./field-helpers.ts";
import { useEditorQuery } from "./use-editor-query.ts";

type FieldValidationBadgeProps = Readonly<{
  replica: EditorWorkspace;
  tupleAddress: NodeAddress;
  suppressed?: boolean;
}>;

export function FieldValidationBadge({ replica, tupleAddress, suppressed = false }: FieldValidationBadgeProps) {
  const { t } = useI18n();
  const tupleKey = addressKey(tupleAddress);
  const query = useMemo(
    () => (suppressed ? undefined : ({ kind: "fieldValue", tupleAddress } as const)),
    [tupleKey, suppressed],
  );
  const data = useEditorQuery(replica, query);
  const validation = data?.validation;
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
