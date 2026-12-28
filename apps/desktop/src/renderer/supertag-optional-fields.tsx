// Purpose: Renders the Optional fields section as an own-only Outliner over optionalFieldsContainer with symmetric field creation actions.

import type { FieldDataType, NodeAddress, NodeId } from "@lode/core/client";
import type { EditorSupertagConfigureData } from "@lode/protocol";
import { Callout, Flex, Icon, List } from "@cairn/ui";
import { AlertTriangle } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { DerivedContainerOutline } from "./derived-container-outline.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { TemplateFieldActions } from "./template-field-actions.tsx";
import { extendPath, pathKeyOf } from "./workspace-helpers.ts";

type OptionalFieldsSectionProps = Readonly<{
  replica: EditorWorkspace;
  supertag: NodeAddress;
  data: EditorSupertagConfigureData;
  closing: boolean;
}>;

export function SupertagOptionalFieldsSection({ replica, supertag, data, closing }: OptionalFieldsSectionProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();

  const {
    supertagKey,
    optionalFieldsContainer: container,
    optionalFieldsContainerKey: containerKey,
    optionalFieldsContainerHasRows,
    hasNonTupleOptionalChildren,
  } = data;
  const ownOptionalFieldIds = new Set(data.optionalFields.map((entry) => entry.field));
  const existingFieldItems = data.discoverableFieldItems.filter(
    (entry) => typeof entry.node === "string" && !ownOptionalFieldIds.has(entry.node),
  );

  const handleCreateField = (dataType: FieldDataType) => {
    void replica
      .dispatch({
        kind: "createOptionalField",
        supertag,
        name: "",
        ...(dataType !== "plain" ? { configPatch: { dataType } } : {}),
      })
      .then((created) => {
        if (created !== undefined && created.containerKey !== undefined) {
          const basePath = [supertagKey, created.containerKey];
          pane.directFocus(created.tuple, 0, undefined, pathKeyOf(extendPath(basePath, created.tupleKey)));
        }
      });
  };

  const handleInsertExistingField = (fieldId: NodeId) => {
    void replica.dispatch({ kind: "addOptionalField", supertag, field: fieldId });
  };

  return (
    <List.Section title={t("configure.optionalTitle")}>
      <List.Content>
        <Flex direction="column" gap="2">
          {hasNonTupleOptionalChildren && (
            <Callout.Root role="status" tone="warning">
              <Callout.Icon>
                <Icon glyph={AlertTriangle} size="sm" />
              </Callout.Icon>
              <Callout.Body>
                <Callout.Text>{t("configure.optionalNonTupleWarning")}</Callout.Text>
              </Callout.Body>
            </Callout.Root>
          )}

          <DerivedContainerOutline
            closing={closing}
            container={container}
            containerKey={containerKey}
            emptyPlaceholderLabel={t("configure.newField")}
            hasRows={optionalFieldsContainerHasRows}
            onActivateEmpty={() => handleCreateField("plain")}
            parentPath={[supertagKey]}
            showTrailingPlaceholder={false}
            title={t("configure.optionalTitle")}
          />

          <TemplateFieldActions
            closing={closing}
            existingFields={existingFieldItems}
            onCreateField={handleCreateField}
            onInsertExistingField={handleInsertExistingField}
          />
        </Flex>
      </List.Content>
    </List.Section>
  );
}
