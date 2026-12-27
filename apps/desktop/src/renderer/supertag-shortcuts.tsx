// Purpose: Renders the Shortcuts section inside Configure Supertag as a live Outliner over homepageContainer with note and reference tab helpers.

import { useState } from "react";
import { storedNode, type NodeAddress } from "@lode/core/client";
import type { EditorSupertagConfigureData } from "@lode/daemon/editor-contract";
import { Button, Flex, Icon, List } from "@cairn/ui";
import { FileText, Link2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { NodeView } from "./node-view-registry.tsx";
import { SupertagTabDialogs, type HomepageDialogMode } from "./supertag-tab-dialogs.tsx";

type SupertagShortcutsSectionProps = Readonly<{
  replica: EditorWorkspace;
  supertag: NodeAddress;
  data: EditorSupertagConfigureData;
  closing: boolean;
}>;

export function SupertagShortcutsSection({ replica, supertag, data, closing }: SupertagShortcutsSectionProps) {
  const { t } = useI18n();
  const [dialogMode, setDialogMode] = useState<HomepageDialogMode>();
  const { homepage, homepageContainer, homepageContainerKey, supertagKey } = data;
  if (homepage === undefined) {
    return null;
  }
  const existingTabIds = new Set(homepage.entries.map((entry) => storedNode(entry.node)));

  return (
    <>
      <List.Section title={t("configure.shortcutsTitle")}>
        <List.Content>
          <Flex direction="column" gap="2">
            {homepageContainer !== undefined && homepageContainerKey !== undefined && (
              <NodeView
                forceViewType="outline"
                isTemplateOrConfig
                node={homepageContainer}
                nodePath={[supertagKey, homepageContainerKey]}
                title={t("configure.shortcutsTitle")}
              />
            )}
            <Flex align="center" gap="1" wrap="wrap">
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
