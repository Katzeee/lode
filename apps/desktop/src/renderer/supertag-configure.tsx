// Purpose: Renders the Configure Supertag Inspector panel (Extend from, Content template, Optional fields, Show checkbox, and Done state mapping).

import {
  addressKey,
  addTag,
  removeTag,
  sameAddress,
  setShowCheckbox,
  type NodeAddress,
  type Workspace,
} from "@lode/core";
import { Box, Button, Card, Chip, DropdownMenu, Flex, Heading, Icon, IconButton, List, Switch, Text } from "@cairn/ui";
import { Hash, Plus, X } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { EmbeddedOutline } from "./embedded-outline.tsx";
import type { PinFor } from "./node-menu.tsx";
import { DoneMappingEditor } from "./supertag-done-mapping.tsx";
import { supertagHue } from "./supertag-hue.ts";
import { SupertagOptionalFieldsSection } from "./supertag-optional-fields.tsx";
import { plainText } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

type SupertagConfigurePanelProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  supertag: NodeAddress;
  closing: boolean;
  pinFor: PinFor;
  onOpenNode: (node: NodeAddress) => void;
  onZoomOut: () => void;
  onClose: () => void;
}>;

export function SupertagConfigurePanel({
  sessions,
  replica,
  supertag,
  closing,
  pinFor,
  onOpenNode,
  onZoomOut,
  onClose,
}: SupertagConfigurePanelProps) {
  const { t } = useI18n();
  const header = replica.readNodeHeader(supertag);
  const supertagName = plainText(header.name).trim() || t("nav.untitled");
  const publishedTags = replica.readPublishedSupertags();
  const appliedTags = header.tags;
  const availableParentTags = publishedTags.filter(
    (entry) => !sameAddress(entry.node, supertag) && !appliedTags.some((tag) => sameAddress(tag.node, entry.node)),
  );
  const doneState = replica.readDoneState(supertag);
  const doneMapping = replica.readDoneStateMapping(supertag);
  const candidateFields = replica.readCandidateFields(supertag);

  return (
    <Box p="4">
      <Flex direction="column" gap="4">
        <Flex align="center" justify="between">
          <Heading as="h2" size="title">
            {t("configure.title")}
          </Heading>
          <IconButton aria-label={t("homepage.closeConfigure")} onClick={onClose} size="sm" variant="ghost">
            <Icon glyph={X} size="sm" />
          </IconButton>
        </Flex>

        <Flex direction="column" gap="2">
          <Heading as="h3" size="label">
            {t("configure.extendTitle")}
          </Heading>
          <Card size="sm">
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
                  <Button disabled={closing} size="sm" variant="ghost">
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
          </Card>
          <Text size="caption" tone="muted">
            {t("configure.extendDescription")}
          </Text>
        </Flex>

        <Flex direction="column" gap="2">
          <Heading as="h3" size="label">
            {t("configure.templateTitle")}
          </Heading>
          <Card size="sm">
            <EmbeddedOutline
              closing={closing}
              onOpenNode={onOpenNode}
              onZoomOut={onZoomOut}
              pinFor={pinFor}
              replica={replica}
              root={supertag}
              sessions={sessions}
              title={supertagName}
            />
          </Card>
          <Text size="caption" tone="muted">
            {t("configure.templateDescription")}
          </Text>
        </Flex>

        <SupertagOptionalFieldsSection closing={closing} replica={replica} supertag={supertag} />

        <Flex direction="column" gap="2">
          <List.Section description={t("configure.doneDescription")} title={t("configure.doneTitle")}>
            <List.Item
              control={
                <Switch
                  checked={doneState.showCheckbox}
                  disabled={closing}
                  onCheckedChange={(checked) => void replica.execute(setShowCheckbox, supertag, checked ? true : null)}
                />
              }
            >
              {t("configure.showCheckbox")}
            </List.Item>
          </List.Section>
          {(doneState.showCheckbox || doneMapping.checked.length > 0 || doneMapping.unchecked.length > 0) && (
            <Card size="sm">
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
      </Flex>
    </Box>
  );
}
