// Purpose: Renders the shared New field + Insert existing field footer bar for Default content and Optional fields Outliners.

import { FIELD_DATA_TYPES, type FieldDataType, type NodeId } from "@lode/core/client";
import type { EditorPickerNodeData } from "@lode/daemon/editor-contract";
import { Button, Flex, Icon, PickerPopover } from "@cairn/ui";
import { ChevronDown, Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { fieldDataTypeIcon, fieldDataTypeLabel } from "./field-helpers.ts";
import { buildNodePickerItem, renderNodePickerItem, type NodePickerSuggestionItem } from "./node-picker-item.tsx";

type TemplateFieldActionsProps = Readonly<{
  existingFields: readonly EditorPickerNodeData[];
  closing: boolean;
  onCreateField: (dataType: FieldDataType) => void;
  onInsertExistingField: (fieldId: NodeId) => void;
}>;

export function TemplateFieldActions({
  existingFields,
  closing,
  onCreateField,
  onInsertExistingField,
}: TemplateFieldActionsProps) {
  const { t } = useI18n();

  const dataTypeItems: readonly NodePickerSuggestionItem[] = FIELD_DATA_TYPES.map((dataType) => ({
    id: dataType,
    label: fieldDataTypeLabel(dataType, t),
    leading: <Icon glyph={fieldDataTypeIcon(dataType)} size="xs" />,
  }));

  const existingFieldItems: readonly NodePickerSuggestionItem[] = existingFields.map((entry) =>
    buildNodePickerItem(entry, t, { showFieldMeta: true }),
  );

  return (
    <Flex align="center" gap="1" wrap="wrap">
      <PickerPopover
        align="start"
        items={dataTypeItems}
        label={t("configure.newField")}
        onSelect={(item) => onCreateField(item.id as FieldDataType)}
        searchable={false}
        trigger={
          <Button disabled={closing} size="sm" variant="ghost">
            <Icon glyph={Plus} size="xs" />
            {t("configure.newField")}
            <Icon glyph={ChevronDown} size="xs" />
          </Button>
        }
      />
      <PickerPopover
        align="start"
        emptyLabel={t("configure.noExistingFields")}
        items={existingFieldItems}
        label={t("configure.insertExistingField")}
        onSelect={(item) => onInsertExistingField(item.id as NodeId)}
        placeholder={t("configure.insertExistingField")}
        renderItem={renderNodePickerItem}
        size="md"
        trigger={
          <Button disabled={closing} size="sm" variant="ghost">
            <Icon glyph={Plus} size="xs" />
            {t("configure.insertExistingField")}
          </Button>
        }
      />
    </Flex>
  );
}
