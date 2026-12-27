// Purpose: Renders the Configure Supertag page with Node-first pickers and uniform Outliners for Default content, Optional fields, and Shortcuts.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  addressKey,
  sameAddress,
  storedNode,
  type FieldDataType,
  type NodeAddress,
  type NodeId,
} from "@lode/core/client";
import { Button, Chip, Flex, Icon, List, Page, PickerPopover, Switch, type BreadcrumbItem } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { buildPageHeaderTarget } from "./commands/targets.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { buildNodePickerItem, renderNodePickerItem, type NodePickerSuggestionItem } from "./node-picker-item.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { NodeView } from "./node-view-registry.tsx";
import { OutlinePageBar } from "./outline-header.tsx";
import { DoneMappingEditor } from "./supertag-done-mapping.tsx";
import { supertagHue } from "./supertag-hue.ts";
import { SupertagOptionalFieldsSection } from "./supertag-optional-fields.tsx";
import { SupertagShortcutsSection } from "./supertag-shortcuts.tsx";
import { TemplateFieldActions } from "./template-field-actions.tsx";
import { useEditorQuery } from "./use-editor-query.ts";
import { usePageCommandContext } from "./use-page-command-context.ts";
import { extendPath, pathKeyOf, plainText } from "./workspace-helpers.ts";

type SupertagConfigurePageProps = Readonly<{
  replica: EditorWorkspace;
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
  const supertagAddrKey = addressKey(supertag);
  const configureQuery = useMemo(() => ({ kind: "supertagConfigure", node: supertag }) as const, [supertagAddrKey]);
  const data = useEditorQuery(replica, configureQuery);

  const header = data?.header;
  const supertagKey = data?.supertagKey ?? supertagAddrKey;
  const doneState = data?.doneState ?? { showCheckbox: false, isDone: false };
  const doneMapping = data?.doneStateMapping ?? { checked: [], unchecked: [], source: "none" as const };
  const hasStoredMapping = doneMapping.checked.length > 0 || doneMapping.unchecked.length > 0;
  const [mappingOpen, setMappingOpen] = useState(hasStoredMapping);

  useEffect(() => {
    setMappingOpen(hasStoredMapping);
  }, [replica, supertagAddrKey, hasStoredMapping]);

  const supertagName = header === undefined ? title : plainText(header.name).trim() || t("nav.untitled");
  const appliedTags = header?.tags ?? [];
  const availableParentTags: readonly NodePickerSuggestionItem[] = (data?.publishedSupertagItems ?? [])
    .filter(
      (entry) => !sameAddress(entry.node, supertag) && !appliedTags.some((tag) => sameAddress(tag.node, entry.node)),
    )
    .map((entry) => buildNodePickerItem(entry, t));

  const presentFieldIds = new Set(
    (data?.outline.rows ?? [])
      .filter((row) => row.kind === "tuple" && row.definition !== undefined)
      .map((row) => storedNode(row.definition!)),
  );
  const existingTemplateFieldItems = (data?.discoverableFieldItems ?? []).filter(
    (entry) => typeof entry.node === "string" && !presentFieldIds.has(entry.node),
  );

  const supertagPath = [supertagKey];
  const headerTarget = buildPageHeaderTarget({
    node: supertag,
    nodePath: supertagPath,
    title,
    hiddenFields: pane.isTrashRoot ? undefined : pane.hiddenFieldCommands,
    onPasteInRoot: onPasteReferenceInRoot,
  });
  usePageCommandContext(true, headerTarget, undefined);

  const configureBreadcrumbs: readonly BreadcrumbItem[] = [
    ...breadcrumbs,
    { label: t("outline.tag", supertagName), onSelect: onBack, current: false },
  ];

  const handleMappingToggle = (checked: boolean) => {
    setMappingOpen(checked);
    if (!checked && hasStoredMapping) {
      void replica.dispatch({ kind: "clearDoneStateMapping", supertag });
    }
  };

  const handleCreateTemplateField = (dataType: FieldDataType) => {
    void (async () => {
      const leaf = await replica.dispatch({ kind: "create", parent: supertag });
      if (leaf === undefined) {
        return;
      }
      const became = await replica.dispatch({
        kind: "becomeTuple",
        line: { parent: supertag, node: leaf.node },
        field: { name: "" },
      });
      if (became === undefined) {
        return;
      }
      if (dataType !== "plain" && became.definition !== undefined) {
        await replica.dispatch({ kind: "configureField", fieldAddress: became.definition, patch: { dataType } });
      }
      const targetPath = pathKeyOf(extendPath([supertagKey], became.key));
      pane.directFocus(became.tuple, 0, undefined, targetPath);
    })();
  };

  const handleInsertExistingTemplateField = (fieldId: NodeId) => {
    void (async () => {
      const leaf = await replica.dispatch({ kind: "create", parent: supertag });
      if (leaf !== undefined) {
        await replica.dispatch({
          kind: "becomeTuple",
          line: { parent: supertag, node: leaf.node },
          field: { id: fieldId },
        });
      }
    })();
  };

  return (
    <Page.Root width="reading">
      <OutlinePageBar
        back={{ label: t("homepage.backToHomepage", supertagName), onSelect: onBack }}
        banner={banner}
        breadcrumbs={configureBreadcrumbs}
        closing={closing}
        header={header}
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
                        closing || !(header?.canRemoveTags ?? false) || typeof tag.node !== "string"
                          ? undefined
                          : () =>
                              void replica.dispatch({ kind: "removeTag", nodes: [supertag], tag: tag.node as NodeId })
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
                  onSelect={(item) =>
                    void replica.dispatch({ kind: "addTag", nodes: [supertag], tag: item.id as NodeId })
                  }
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
                  nodePath={[supertagKey]}
                  title={supertagName}
                />
                <TemplateFieldActions
                  closing={closing}
                  existingFields={existingTemplateFieldItems}
                  onCreateField={handleCreateTemplateField}
                  onInsertExistingField={handleInsertExistingTemplateField}
                />
              </Flex>
            </List.Content>
          </List.Section>

          {data !== undefined && (
            <SupertagOptionalFieldsSection closing={closing} data={data} replica={replica} supertag={supertag} />
          )}

          <List.Section title={t("configure.doneTitle")}>
            <List.Item
              control={
                <Switch
                  aria-label={t("configure.showCheckbox")}
                  checked={doneState.showCheckbox}
                  disabled={closing}
                  onCheckedChange={(checked) =>
                    void replica.dispatch({ kind: "setShowCheckbox", nodes: [supertag], show: checked ? true : null })
                  }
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
                {mappingOpen && data !== undefined && (
                  <List.Content>
                    <DoneMappingEditor
                      candidateFieldItems={data.candidateFieldItems}
                      closing={closing}
                      fieldOptionItemsByField={data.fieldOptionItemsByField}
                      mapping={data.doneStateMapping}
                      replica={replica}
                      supertag={supertag}
                    />
                  </List.Content>
                )}
              </>
            )}
          </List.Section>

          {data !== undefined && (
            <SupertagShortcutsSection closing={closing} data={data} replica={replica} supertag={supertag} />
          )}
        </Flex>
      </Page.Content>
    </Page.Root>
  );
}
