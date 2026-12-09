// Purpose: Renders the Advanced options → Shortcuts section inside Configure Supertag for managing homepage note/reference entries.

import { useState } from "react";
import { addressKey, removeSupertagTab, type NodeAddress, type Workspace } from "@lode/core";
import { Button, Card, Flex, Heading, Icon, IconButton, Separator, Text, Tooltip } from "@cairn/ui";
import { FileText, Link2, Trash2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { NodeBullet } from "./node-line.tsx";
import { viewAccountFor } from "./node-view-helpers.ts";
import { SupertagTabDialogs, type HomepageDialogMode } from "./supertag-tab-dialogs.tsx";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { plainText } from "./workspace-helpers.ts";

type SupertagShortcutsSectionProps = Readonly<{
  replica: Workspace;
  supertag: NodeAddress;
  supertagName: string;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
}>;

export function SupertagShortcutsSection({
  replica,
  supertag,
  supertagName,
  closing,
  onOpenNode,
}: SupertagShortcutsSectionProps) {
  const { t } = useI18n();
  const [dialogMode, setDialogMode] = useState<HomepageDialogMode>();
  const homepage = useWorkspaceRead(replica, () => replica.readSupertagHomepage(supertag, viewAccountFor(replica)), [
    addressKey(supertag),
  ]);
  if (homepage === undefined) {
    return null;
  }
  const existingTabIds = new Set(homepage.entries.map((entry) => entry.node));

  return (
    <>
      <Card size="md">
        <Flex direction="column" gap="3">
          <Flex direction="column" gap="1">
            <Heading as="h2" size="title">
              {t("configure.advancedTitle")}
            </Heading>
          </Flex>
          <Separator />
          <Flex direction="column" gap="2">
            <Flex direction="column" gap="1">
              <Heading as="h3" size="label">
                {t("configure.shortcutsTitle")}
              </Heading>
              <Text size="caption" tone="muted">
                {t("configure.shortcutsDescription", supertagName)}
              </Text>
            </Flex>
            <Card size="sm" variant="muted">
              <Flex direction="column" gap="2">
                {homepage.entries.map((entry) => {
                  const label = plainText(entry.header.name).trim() || t("nav.untitled");
                  const isSearch = entry.kind === "search" || entry.header.kind === "search";
                  return (
                    <Flex align="center" gap="2" justify="between" key={entry.node}>
                      <Flex align="center" gap="2" minWidth="0">
                        <NodeBullet
                          header={{ ...entry.header, kind: isSearch ? "search" : undefined }}
                          label={t("homepage.openTabNode")}
                          node={entry.node}
                          onClick={() => onOpenNode(entry.node)}
                          reference={entry.link === "reference"}
                        />
                        <Text size="body">{label}</Text>
                      </Flex>
                      <Tooltip content={t("homepage.removeTab")}>
                        <IconButton
                          aria-label={t("homepage.removeTab")}
                          disabled={closing}
                          onClick={() => void replica.execute(removeSupertagTab, supertag, entry.node)}
                          size="sm"
                          variant="ghost"
                        >
                          <Icon glyph={Trash2} size="xs" />
                        </IconButton>
                      </Tooltip>
                    </Flex>
                  );
                })}
                {homepage.entries.length > 0 && <Separator />}
                <Flex align="center" gap="2" wrap="wrap">
                  <Button disabled={closing} onClick={() => setDialogMode("note")} size="sm" variant="ghost">
                    <Icon glyph={FileText} size="xs" />
                    {t("homepage.addNoteTab")}
                  </Button>
                  <Button disabled={closing} onClick={() => setDialogMode("reference")} size="sm" variant="ghost">
                    <Icon glyph={Link2} size="xs" />
                    {t("homepage.addReferenceTab")}
                  </Button>
                </Flex>
              </Flex>
            </Card>
          </Flex>
        </Flex>
      </Card>

      <SupertagTabDialogs
        existingTabIds={existingTabIds}
        mode={dialogMode}
        onClose={() => setDialogMode(undefined)}
        onTabAdded={() => undefined}
        replica={replica}
        supertag={supertag}
        supertagId={homepage.supertag}
      />
    </>
  );
}
