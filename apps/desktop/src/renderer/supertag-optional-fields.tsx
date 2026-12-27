// Purpose: Renders the Optional fields section as a true Outliner over optionalFieldsContainer plus inherited optional field references and symmetric field creation actions.

import type { FieldDataType, NodeAddress, NodeId } from "@lode/core/client";
import type { EditorSupertagConfigureData } from "@lode/daemon/editor-contract";
import { Chip, Flex, List, Outline } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { fieldDataTypeIcon } from "./field-helpers.ts";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { NodeView } from "./node-view-registry.tsx";
import { supertagHue } from "./supertag-hue.ts";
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

  const { supertagKey, optionalFieldsContainer: container, optionalFieldsContainerKey: containerKey } = data;
  const optionalFieldIds = new Set(data.optionalFields.map((entry) => entry.field));
  const existingFieldItems = data.discoverableFieldItems.filter(
    (entry) => typeof entry.node === "string" && !optionalFieldIds.has(entry.node),
  );
  const inheritedFields = data.inheritedOptionalFields;

  const handleCreateField = (dataType: FieldDataType) => {
    void (async () => {
      const created = await replica.dispatch({ kind: "createOptionalField", supertag, name: "" });
      if (created === undefined) {
        return;
      }
      if (dataType !== "plain") {
        await replica.dispatch({ kind: "configureField", fieldAddress: created.field, patch: { dataType } });
      }
      if (created.containerKey !== undefined) {
        const basePath = [supertagKey, created.containerKey];
        const targetPath = pathKeyOf(extendPath(basePath, created.tupleKey));
        pane.directFocus(created.tuple, 0, undefined, targetPath);
      }
    })();
  };

  const handleInsertExistingField = (fieldId: NodeId) => {
    void replica.dispatch({ kind: "addOptionalField", supertag, field: fieldId });
  };

  return (
    <List.Section title={t("configure.optionalTitle")}>
      <List.Content>
        <Flex direction="column" gap="2">
          {container !== undefined && containerKey !== undefined ? (
            <NodeView
              forceViewType="outline"
              isTemplateOrConfig
              node={container}
              nodePath={[supertagKey, containerKey]}
              title={t("configure.optionalTitle")}
            />
          ) : (
            <Outline.Root label={t("configure.optionalTitle")}>
              <Outline.Placeholder
                disabled={closing}
                label={t("configure.newField")}
                onActivate={() => handleCreateField("plain")}
              />
            </Outline.Root>
          )}

          {inheritedFields.length > 0 && (
            <Outline.Root label={t("configure.optionalTitle")}>
              {inheritedFields.map((entry) => {
                const fieldName = entry.fieldName || t("nav.untitled");
                const sourceTagName = entry.sourceTagName || t("nav.untitled");
                return (
                  <Outline.Item
                    bulletLabel={t("field.configure")}
                    content={fieldName}
                    icon={fieldDataTypeIcon(entry.dataType)}
                    key={entry.field}
                    onBulletClick={() => pane.onOpenConfigure(entry.field)}
                    reference
                    tags={
                      <Chip disabled={closing} hue={supertagHue(entry.sourceTag, sourceTagName)} inline prefix="#">
                        {sourceTagName}
                      </Chip>
                    }
                  />
                );
              })}
            </Outline.Root>
          )}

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
