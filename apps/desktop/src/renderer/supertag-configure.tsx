// Purpose: Renders the 2nd-level Configure Supertag page (Extend from, unified Content template with Default content, Optional fields, Show checkbox, and collapsible Done state mapping).

import { useEffect, useState, type ReactNode } from "react";
import {
  addressKey,
  addTag,
  clearDoneStateMapping,
  removeTag,
  sameAddress,
  setShowCheckbox,
  type NodeAddress,
  type Workspace,
} from "@lode/core";
import {
  Badge,
  Button,
  Card,
  Chip,
  DropdownMenu,
  Flex,
  Heading,
  Icon,
  Page,
  Separator,
  Switch,
  Text,
  type BreadcrumbItem,
} from "@cairn/ui";
import { Hash, Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { PageHeaderTarget } from "./commands/types.ts";
import { NodeView } from "./node-view-registry.tsx";
import { OutlinePageBar } from "./outline-header.tsx";
import { DoneMappingEditor } from "./supertag-done-mapping.tsx";
import { supertagHue } from "./supertag-hue.ts";
import { SupertagOptionalFieldsSection } from "./supertag-optional-fields.tsx";
import { SupertagShortcutsSection } from "./supertag-shortcuts.tsx";
import { usePageCommandContext } from "./use-page-command-context.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { plainText, stableAddressKey } from "./workspace-helpers.ts";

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
  const { header, publishedTags, doneState, doneMapping, candidateFields } = useWorkspaceRead(
    replica,
    () => ({
      header: replica.readNodeHeader(supertag),
      publishedTags: replica.readPublishedSupertags(),
      doneState: replica.readDoneState(supertag),
      doneMapping: replica.readDoneStateMapping(supertag),
      candidateFields: replica.readCandidateFields(supertag),
    }),
    [addressKey(supertag)],
  );
  const supertagName = plainText(header.name).trim() || t("nav.untitled");
  const appliedTags = header.tags;
  const availableParentTags = publishedTags.filter(
    (entry) => !sameAddress(entry.node, supertag) && !appliedTags.some((tag) => sameAddress(tag.node, entry.node)),
  );
  const hasStoredMapping = doneMapping.checked.length > 0 || doneMapping.unchecked.length > 0;
  const [mappingOpen, setMappingOpen] = useState(hasStoredMapping);

  useEffect(() => {
    setMappingOpen(hasStoredMapping);
  }, [replica, supertag, hasStoredMapping]);

  const headerTarget: PageHeaderTarget = {
    kind: "page-header",
    node: supertag,
    title,
    offersChildInput: false,
    isSchemaRoot: false,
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

  return (
    <Page.Root width="reading">
      <OutlinePageBar
        back={{ label: t("homepage.backToHomepage", supertagName), onSelect: onBack }}
        banner={banner}
        breadcrumbs={configureBreadcrumbs}
        closing={closing}
        offersChildInput={false}
        onHistory={onHistory}
        onOpenNode={onOpenNode}
        onPasteReferenceInRoot={onPasteReferenceInRoot}
        replica={replica}
        root={supertag}
        title={title}
        titleActions={
          <Badge size="sm" tone="neutral">
            {t("configure.title")}
          </Badge>
        }
      />
      <Page.Content>
        <Flex direction="column" gap="4">
          <Card size="md">
            <Flex direction="column" gap="3">
              <Flex direction="column" gap="1">
                <Heading as="h2" size="title">
                  {t("configure.extendTitle")}
                </Heading>
                <Text size="caption" tone="muted">
                  {t("configure.extendDescription")}
                </Text>
              </Flex>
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
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger>
                    <Button disabled={closing} size="sm" variant="secondary">
                      <Icon glyph={Plus} size="xs" />
                      {t("configure.addParentTag")}
                    </Button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Content align="start">
                    {availableParentTags.length === 0 ? (
                      <DropdownMenu.Item disabled>
                        <Text size="label" tone="muted">
                          {t("schema.noAvailableTags")}
                        </Text>
                      </DropdownMenu.Item>
                    ) : (
                      availableParentTags.map((entry) => (
                        <DropdownMenu.Item
                          key={entry.node}
                          onSelect={() => void replica.execute(addTag, [supertag], entry.node)}
                        >
                          <Icon glyph={Hash} size="sm" />
                          {t("outline.tag", entry.name)}
                        </DropdownMenu.Item>
                      ))
                    )}
                  </DropdownMenu.Content>
                </DropdownMenu.Root>
              </Flex>
            </Flex>
          </Card>

          <Card size="md">
            <Flex direction="column" gap="4">
              <Flex direction="column" gap="1">
                <Heading as="h2" size="title">
                  {t("configure.templateTitle")}
                </Heading>
                <Text size="caption" tone="muted">
                  {t("configure.templateDescription")}
                </Text>
              </Flex>

              <Separator />

              <Flex direction="column" gap="2">
                <Heading as="h3" size="label">
                  {t("configure.defaultContent")}
                </Heading>
                <Card size="sm" variant="muted">
                  <NodeView
                    forceViewType="outline"
                    inset="inline"
                    isTemplateOrConfig
                    node={supertag}
                    nodePath={[stableAddressKey(replica, supertag)]}
                    title={supertagName}
                  />
                </Card>
              </Flex>

              <Separator />

              <SupertagOptionalFieldsSection closing={closing} replica={replica} supertag={supertag} />

              <Separator />

              <Flex align="center" gap="3" justify="between">
                <Flex direction="column" gap="1">
                  <Heading as="h3" size="label">
                    {t("configure.showCheckbox")}
                  </Heading>
                  <Text size="caption" tone="muted">
                    {t("configure.doneDescription")}
                  </Text>
                </Flex>
                <Switch
                  aria-label={t("configure.showCheckbox")}
                  checked={doneState.showCheckbox}
                  disabled={closing}
                  onCheckedChange={(checked) => void replica.execute(setShowCheckbox, supertag, checked ? true : null)}
                />
              </Flex>

              {(doneState.showCheckbox || hasStoredMapping) && (
                <>
                  <Separator />
                  <Flex direction="column" gap="3">
                    <Flex align="center" gap="3" justify="between">
                      <Flex direction="column" gap="1">
                        <Heading as="h3" size="label">
                          {t("configure.mapToggleLabel")}
                        </Heading>
                        <Text size="caption" tone="muted">
                          {t("configure.mapToggleDescription")}
                        </Text>
                      </Flex>
                      <Switch
                        aria-label={t("configure.mapToggleLabel")}
                        checked={mappingOpen}
                        disabled={closing}
                        onCheckedChange={handleMappingToggle}
                      />
                    </Flex>
                    {mappingOpen && (
                      <Card size="sm" variant="muted">
                        <DoneMappingEditor
                          candidateFields={candidateFields}
                          closing={closing}
                          mapping={doneMapping}
                          replica={replica}
                          supertag={supertag}
                        />
                      </Card>
                    )}
                  </Flex>
                </>
              )}
            </Flex>
          </Card>

          <SupertagShortcutsSection
            closing={closing}
            onOpenNode={onOpenNode}
            replica={replica}
            supertag={supertag}
            supertagName={supertagName}
          />
        </Flex>
      </Page.Content>
    </Page.Root>
  );
}
