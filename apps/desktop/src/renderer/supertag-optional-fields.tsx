// Purpose: Renders the Optional fields section as a true Outliner over optionalFieldsContainer plus inherited optional field references and symmetric field creation actions.

import {
  addressKey,
  addOptionalField,
  configureField,
  createOptionalField,
  type FieldDataType,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { Chip, Flex, List, Outline } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { fieldDataTypeIcon } from "./field-helpers.ts";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { collectDiscoverableFields } from "./node-view-helpers.ts";
import { NodeView } from "./node-view-registry.tsx";
import { supertagHue } from "./supertag-hue.ts";
import { TemplateFieldActions } from "./template-field-actions.tsx";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { extendPath, pathKeyOf, plainText, stableAddressKey } from "./workspace-helpers.ts";

type OptionalFieldsSectionProps = Readonly<{
  replica: Workspace;
  supertag: NodeAddress;
  closing: boolean;
}>;

export function SupertagOptionalFieldsSection({ replica, supertag, closing }: OptionalFieldsSectionProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();

  const { container, inheritedFields, existingFieldCandidates } = useWorkspaceRead(replica, () => {
    const nextContainer = replica.readSupertagOptionalFieldsContainer(supertag);
    const allOptional = replica.readSupertagOptionalFields(supertag);
    const optionalFieldIds = new Set(allOptional.map((entry) => entry.field));
    return {
      container: nextContainer,
      inheritedFields: allOptional
        .filter((entry) => entry.inherited)
        .map((entry) => ({
          field: entry.field,
          sourceTag: entry.sourceTag,
          fieldName: plainText(replica.readNodeHeader(entry.field).name).trim() || t("nav.untitled"),
          sourceTagName: plainText(replica.readNodeHeader(entry.sourceTag).name).trim() || t("nav.untitled"),
          dataType: replica.readFieldConfig(entry.field).dataType,
        })),
      existingFieldCandidates: collectDiscoverableFields(replica).filter((field) => !optionalFieldIds.has(field)),
    };
  }, [addressKey(supertag), t]);

  const handleCreateField = (dataType: FieldDataType) => {
    const created = replica.execute(createOptionalField, supertag, "");
    if (created === undefined) {
      return;
    }
    if (dataType !== "plain") {
      replica.execute(configureField, created.field, { dataType });
    }
    const nextContainer = replica.readSupertagOptionalFieldsContainer(supertag);
    if (nextContainer !== undefined) {
      const basePath = [stableAddressKey(replica, supertag), stableAddressKey(replica, nextContainer)];
      const targetPath = pathKeyOf(extendPath(basePath, stableAddressKey(replica, created.tuple)));
      pane.directFocus(created.tuple, 0, undefined, targetPath);
    }
  };

  const handleInsertExistingField = (fieldId: NodeId) => {
    replica.execute(addOptionalField, supertag, fieldId);
  };

  return (
    <List.Section title={t("configure.optionalTitle")}>
      <List.Content>
        <Flex direction="column" gap="2">
          {container !== undefined ? (
            <NodeView
              forceViewType="outline"
              isTemplateOrConfig
              node={container}
              nodePath={[stableAddressKey(replica, supertag), stableAddressKey(replica, container)]}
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
              {inheritedFields.map((entry) => (
                <Outline.Item
                  bulletLabel={t("field.configure")}
                  content={entry.fieldName}
                  icon={fieldDataTypeIcon(entry.dataType)}
                  key={entry.field}
                  onBulletClick={() => pane.onOpenConfigure(entry.field)}
                  reference
                  tags={
                    <Chip disabled={closing} hue={supertagHue(entry.sourceTag, entry.sourceTagName)} inline prefix="#">
                      {entry.sourceTagName}
                    </Chip>
                  }
                />
              ))}
            </Outline.Root>
          )}

          <TemplateFieldActions
            closing={closing}
            existingFieldIds={existingFieldCandidates}
            onCreateField={handleCreateField}
            onInsertExistingField={handleInsertExistingField}
            replica={replica}
          />
        </Flex>
      </List.Content>
    </List.Section>
  );
}
