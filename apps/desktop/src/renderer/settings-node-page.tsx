// Purpose: Renders the workspace Settings node as a horizontal tabbed OutlinePage delegating each tab body to SettingsSectionBody.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { addressKey, type NodeAddress, type NodeHeader } from "@lode/core/client";
import { Page, PageBar, Tabs, type BreadcrumbItem } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { buildPageHeaderTarget } from "./commands/targets.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { nodeDisplayLabel } from "./journal-format.ts";
import { OutlinePageBar } from "./outline-header.tsx";
import { SettingsSectionBody } from "./settings-section-body.tsx";
import { useEditorQuery } from "./use-editor-query.ts";
import { usePageCommandContext } from "./use-page-command-context.ts";

type SettingsNodePageProps = Readonly<{
  replica: EditorWorkspace;
  root: NodeAddress;
  rootKey: string;
  header: NodeHeader;
  title: string;
  breadcrumbs: readonly BreadcrumbItem[];
  banner?: ReactNode;
  closing: boolean;
  onHistory: (action: "undo" | "redo") => void;
  onOpenNode: (node: NodeAddress) => void;
  onPasteReferenceInRoot: () => void;
}>;

export function SettingsNodePage({
  replica,
  root,
  rootKey,
  header,
  title,
  breadcrumbs,
  banner,
  closing,
  onHistory,
  onOpenNode,
  onPasteReferenceInRoot,
}: SettingsNodePageProps) {
  const { locale, t } = useI18n();
  const [selectedTab, setSelectedTab] = useState<string | undefined>();

  useEffect(() => {
    setSelectedTab(undefined);
  }, [replica]);

  const outlineQuery = useMemo(() => ({ kind: "outline" as const, node: root }), [root]);
  const outlineData = useEditorQuery(replica, outlineQuery);
  const sections = outlineData?.outline.rows ?? [];
  const activeSection = sections.find((row) => addressKey(row.node) === selectedTab) ?? sections[0];
  const activeTabValue = activeSection === undefined ? "" : addressKey(activeSection.node);
  const activeSectionKey =
    activeSection === undefined ? "" : (outlineData?.stableIds[activeTabValue] ?? activeTabValue);

  const headerTarget = buildPageHeaderTarget({
    node: root,
    title,
    onPasteInRoot: onPasteReferenceInRoot,
  });
  usePageCommandContext(true, headerTarget, undefined);

  const tabsRow = (
    <PageBar.TabList variant="underline">
      {sections.map((section) => {
        const value = addressKey(section.node);
        return (
          <Tabs.Trigger key={value} value={value}>
            {nodeDisplayLabel(replica.system, section.node, section.name, undefined, locale, t, "compact")}
          </Tabs.Trigger>
        );
      })}
    </PageBar.TabList>
  );

  return (
    <Tabs.Root onValueChange={setSelectedTab} value={activeTabValue}>
      <Page.Root width="standard">
        <OutlinePageBar
          banner={banner}
          breadcrumbs={breadcrumbs}
          closing={closing}
          header={header}
          headerTarget={headerTarget}
          onHistory={onHistory}
          onOpenNode={onOpenNode}
          replica={replica}
          root={root}
          tabs={tabsRow}
          title={title}
        />
        <Page.Content spacing="compact">
          {activeSection !== undefined && (
            <SettingsSectionBody
              closing={closing}
              description={activeSection.description}
              replica={replica}
              section={activeSection.node}
              sectionPath={rootKey === "" ? [activeSectionKey] : [rootKey, activeSectionKey]}
              title={nodeDisplayLabel(replica.system, activeSection.node, activeSection.name, undefined, locale, t)}
            />
          )}
        </Page.Content>
      </Page.Root>
    </Tabs.Root>
  );
}
