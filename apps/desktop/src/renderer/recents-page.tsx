// Purpose: Renders the Recents page listing recently visited workspace nodes with direct click navigation.

import { addressKey, type NodeAddress, type Workspace } from "@lode/core";
import { EmptyState, Icon, List, Page, PageBar } from "@cairn/ui";
import { Clock, FileText } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { findNodeByKey, plainText } from "./workspace-helpers.ts";

type RecentsPageProps = Readonly<{
  replica: Workspace;
  recentKeys: readonly string[];
  onOpenNode: (node: NodeAddress) => void;
}>;

export function RecentsPage({ replica, recentKeys, onOpenNode }: RecentsPageProps) {
  const { t } = useI18n();
  const entries = recentKeys.flatMap((key) => {
    const address = findNodeByKey(replica, key);
    if (address === undefined) {
      return [];
    }
    const name = plainText(replica.readNodeHeader(address).name).trim();
    return [{ address, key: addressKey(address), label: name === "" ? t("nav.untitled") : name }];
  });

  return (
    <Page.Root width="standard">
      <PageBar.Root titleDisplay="large">
        <PageBar.Title>{t("nav.recents")}</PageBar.Title>
      </PageBar.Root>
      <Page.Content>
        {entries.length === 0 ? (
          <EmptyState>
            <EmptyState.Illustration>
              <Icon glyph={Clock} size="lg" />
            </EmptyState.Illustration>
            <EmptyState.Title>{t("nav.recentsEmpty")}</EmptyState.Title>
          </EmptyState>
        ) : (
          <List.Section>
            {entries.map((entry) => (
              <List.Item icon={FileText} key={entry.key} onClick={() => onOpenNode(entry.address)}>
                {entry.label}
              </List.Item>
            ))}
          </List.Section>
        )}
      </Page.Content>
    </Page.Root>
  );
}
