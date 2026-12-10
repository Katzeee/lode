// Purpose: Renders the Configure Supertag page with Node-first pickers and uniform Outliners for Default content, Optional fields, and Shortcuts.

import { useEffect, useState, type ReactNode } from "react";
import {
  addressKey,
  addTag,
  becomeTuple,
  clearDoneStateMapping,
  configureField,
  create,
  removeTag,
  sameAddress,
  setShowCheckbox,
  storedNode,
  type FieldDataType,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { Button, Chip, Flex, Icon, List, Page, PickerPopover, Switch, type BreadcrumbItem } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { PageHeaderTarget } from "./commands/types.ts";
import { buildNodePickerItem, renderNodePickerItem, type NodePickerSuggestionItem } from "./node-picker-item.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { collectDiscoverableFields } from "./node-view-helpers.ts";
import { NodeView } from "./node-view-registry.tsx";
import { OutlinePageBar } from "./outline-header.tsx";
import { DoneMappingEditor } from "./supertag-done-mapping.tsx";
import { supertagHue } from "./supertag-hue.ts";
import { SupertagOptionalFieldsSection } from "./supertag-optional-fields.tsx";
import { SupertagShortcutsSection } from "./supertag-shortcuts.tsx";
import { TemplateFieldActions } from "./template-field-actions.tsx";
import { usePageCommandContext } from "./use-page-command-context.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { extendPath, pathKeyOf, plainText, stableAddressKey } from "./workspace-helpers.ts";

type SupertagConfigurePageProps = Readonly<{
  replica: Workspace;
  supertag: NodeAddress;
  title: string;
  breadcrumbs: readonly BreadcrumbItem[];
  banner?: ReactNode;
  closing: boolean;
  onHistory: (action: "undo" | "redo") => void;
  onOpenNode: (node: NodeAddress) => void;
  onPasteReferenceInRoot: () => void;
  onBack: () => void;
}>;

export function SupertagConfigurePage({
  replica,
  supertag,
  title,
  breadcrumbs,
  banner,
  closing,
  onHistory,
  onOpenNode,
  onPasteReferenceInRoot,
  onBack,
}: SupertagConfigurePageProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const { header, publishedTags, doneState, doneMapping, candidateFields, existingTemplateFieldCandidates } =
    useWorkspaceRead(replica, () => {
      const outlineRows = replica.readOutline(supertag).rows;
      const presentFieldIds = new Set(
        outlineRows
          .filter((row) => row.kind === "tuple" && row.definition !== undefined)
          .map((row) => storedNode(row.definition!)),
      );
      return {
        header: replica.readNodeHeader(supertag),
        publishedTags: replica.readPublishedSupertags(),
        doneState: replica.readDoneState(supertag),
        doneMapping: replica.readDoneStateMapping(supertag),
        candidateFields: replica.readCandidateFields(supertag),
        existingTemplateFieldCandidates: collectDiscoverableFields(replica).filter(
          (fieldId) => !presentFieldIds.has(fieldId),
        ),
      };
    }, [addressKey(supertag)]);
  const supertagName = plainText(header.name).trim() || t("nav.untitled");
  const appliedTags = header.tags;
  const availableParentTags: readonly NodePickerSuggestionItem[] = publishedTags
    .filter(
      (entry) => !sameAddress(entry.node, supertag) && !appliedTags.some((tag) => sameAddress(tag.node, entry.node)),
    )
    .map((entry) => buildNodePickerItem(replica, entry.node, t));
  const hasStoredMapping = doneMapping.checked.length > 0 || doneMapping.unchecked.length > 0;
  const [mappingOpen, setMappingOpen] = useState(hasStoredMapping);

  useEffect(() => {
    setMappingOpen(hasStoredMapping);
  }, [replica, supertag, hasStoredMapping]);

  const supertagPath = [stableAddressKey(replica, supertag)];
  const headerTarget: PageHeaderTarget = {
    kind: "page-header",
    node: supertag,
    nodePath: supertagPath,
    title,
    offersChildInput: false,
    isSchemaRoot: false,
    hiddenFields: pane.isTrashRoot ? undefined : pane.hiddenFieldCommands,
    onPasteInRoot: onPasteReferenceInRoot,
  };
  usePageCommandContext(true, headerTarget, undefined);

  const configureBreadcrumbs: readonly BreadcrumbItem[] = [
    ...breadcrumbs,
    { label: t("outline.tag", supertagName), onSelect: onBack, current: false },
  ];

  const handleMappingToggle = (checked: boolean) => {
    setMappingOpen(checked);
    if (!checked && hasStoredMapping) {
      replica.execute(clearDoneStateMapping, supertag);
    }
  };

  const handleCreateTemplateField = (dataType: FieldDataType) => {
    const leaf = replica.execute(create, supertag);
    if (leaf === undefined) {
      return;
    }
    const tuple = replica.execute(becomeTuple, { parent: supertag, node: leaf }, { name: "" });
    if (tuple === undefined) {
      return;
    }
    const def = replica.readNodeHeader(tuple).definition;
    if (dataType !== "plain" && def !== undefined) {
      replica.execute(configureField, def, { dataType });
    }
    const basePath = [stableAddressKey(replica, supertag)];
    const targetPath = pathKeyOf(extendPath(basePath, stableAddressKey(replica, tuple)));
    pane.directFocus(tuple, 0, undefined, targetPath);
  };

  const handleInsertExistingTemplateField = (fieldId: NodeId) => {
    const leaf = replica.execute(create, supertag);
    if (leaf !== undefined) {
      replica.execute(becomeTuple, { parent: supertag, node: leaf }, { id: fieldId });
    }
  };

  return (
    <Page.Root width="reading">
      <OutlinePageBar
        back={{ label: t("homepage.backToHomepage", supertagName), onSelect: onBack }}
        banner={banner}
        breadcrumbs={configureBreadcrumbs}
        closing={closing}
        headerTarget={headerTarget}
        onHistory={onHistory}
        onOpenNode={onOpenNode}
        replica={replica}
        root={supertag}
        title={title}
      />
      <Page.Content>
        <Flex direction="column" gap="5">
          <List.Section title={t("configure.extendTitle")}>
            <List.Content>
              <Flex align="center" gap="1" wrap="wrap">
                {appliedTags.map((tag) => {
                  const tagName = plainText(tag.name).trim() || t("nav.untitled");
                  return (
                    <Chip
                      disabled={closing}
                      hue={supertagHue(tag.node, tagName)}
                      inline
                      key={addressKey(tag.node)}
                      onRemove={
                        closing || !header.canRemoveTags
                          ? undefined
                          : () => void replica.execute(removeTag, [supertag], tag.node)
                      }
                      onSelect={() => onOpenNode(tag.node)}
                      prefix="#"
                      removeLabel={t("tag.remove", tagName)}
                    >
                      {tagName}
                    </Chip>
                  );
                })}
                <PickerPopover
                  align="start"
                  emptyLabel={t("schema.noAvailableTags")}
                  items={availableParentTags}
                  label={t("configure.addParentTag")}
                  onSelect={(item) => void replica.execute(addTag, [supertag], item.id as NodeId)}
                  placeholder={t("field.searchSupertagsPlaceholder")}
                  renderItem={renderNodePickerItem}
                  trigger={
                    <Button disabled={closing} size="sm" variant="secondary">
                      <Icon glyph={Plus} size="xs" />
                      {t("configure.addParentTag")}
                    </Button>
                  }
                />
              </Flex>
            </List.Content>
          </List.Section>

          <List.Section title={t("configure.defaultContent")}>
            <List.Content>
              <Flex direction="column" gap="2">
                <NodeView
                  forceViewType="outline"
                  isTemplateOrConfig
                  node={supertag}
                  nodePath={[stableAddressKey(replica, supertag)]}
                  title={supertagName}
                />
                <TemplateFieldActions
                  closing={closing}
                  existingFieldIds={existingTemplateFieldCandidates}
                  onCreateField={handleCreateTemplateField}
                  onInsertExistingField={handleInsertExistingTemplateField}
                  replica={replica}
                />
              </Flex>
            </List.Content>
          </List.Section>

          <SupertagOptionalFieldsSection closing={closing} replica={replica} supertag={supertag} />

          <List.Section title={t("configure.doneTitle")}>
            <List.Item
              control={
                <Switch
                  aria-label={t("configure.showCheckbox")}
                  checked={doneState.showCheckbox}
                  disabled={closing}
                  onCheckedChange={(checked) => void replica.execute(setShowCheckbox, supertag, checked ? true : null)}
                />
              }
            >
              {t("configure.showCheckbox")}
            </List.Item>

            {(doneState.showCheckbox || hasStoredMapping) && (
              <>
                <List.Item
                  control={
                    <Switch
                      aria-label={t("configure.mapToggleLabel")}
                      checked={mappingOpen}
                      disabled={closing}
                      onCheckedChange={handleMappingToggle}
                    />
                  }
                >
                  {t("configure.mapToggleLabel")}
                </List.Item>
                {mappingOpen && (
                  <List.Content>
                    <DoneMappingEditor
                      candidateFields={candidateFields}
                      closing={closing}
                      mapping={doneMapping}
                      replica={replica}
                      supertag={supertag}
                    />
                  </List.Content>
                )}
              </>
            )}
          </List.Section>

          <SupertagShortcutsSection closing={closing} replica={replica} supertag={supertag} />
        </Flex>
      </Page.Content>
    </Page.Root>
  );
}
