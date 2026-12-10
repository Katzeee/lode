// Purpose: Renders the Shortcuts settings section inside Configure Supertag for managing homepage note and reference entries.

import { useState } from "react";
import { addressKey, removeSupertagTab, storedNode, type NodeAddress, type Workspace } from "@lode/core";
import { Button, Flex, Icon, IconButton, List, Tooltip } from "@cairn/ui";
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
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
}>;

export function SupertagShortcutsSection({ replica, supertag, closing, onOpenNode }: SupertagShortcutsSectionProps) {
  const { t } = useI18n();
  const [dialogMode, setDialogMode] = useState<HomepageDialogMode>();
  const homepage = useWorkspaceRead(replica, () => replica.readSupertagHomepage(supertag, viewAccountFor(replica)), [
    addressKey(supertag),
  ]);
  if (homepage === undefined) {
    return null;
  }
  const existingTabIds = new Set(homepage.entries.map((entry) => storedNode(entry.node)));

  return (
    <>
      <List.Section title={t("configure.shortcutsTitle")}>
        {homepage.entries.map((entry) => {
          const label = plainText(entry.header.name).trim() || t("nav.untitled");
          const isSearch = entry.kind === "search" || entry.header.kind === "search";
          return (
            <List.Item
              key={addressKey(entry.node)}
              trailing={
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
              }
            >
              <Flex align="center" gap="2" minWidth="0">
                <NodeBullet
                  header={{ ...entry.header, kind: isSearch ? "search" : undefined }}
                  label={t("homepage.openTabNode")}
                  node={entry.node}
                  onClick={() => onOpenNode(entry.node)}
                  reference={entry.link === "reference"}
                />
                {label}
              </Flex>
            </List.Item>
          );
        })}

        <List.Content>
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
        </List.Content>
      </List.Section>

      <SupertagTabDialogs
        existingTabIds={existingTabIds}
        mode={dialogMode}
        onClose={() => setDialogMode(undefined)}
        onTabAdded={() => undefined}
        replica={replica}
        supertag={supertag}
      />
    </>
  );
}
