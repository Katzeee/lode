// Purpose: Provides the Add Tag palette for applying or creating supertags across one or multiple selected nodes via Cairn CommandPalette.

import { useEffect, useState } from "react";
import { addTag, createAndApplyTag, type NodeAddress, type Workspace } from "@lode/core";
import { CommandPalette, Icon } from "@cairn/ui";
import { Hash, Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { renderNodePickerItem } from "./node-picker-item.tsx";
import { buildTagOptions, useTagQuery, type TagOption } from "./tag-picker.tsx";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

type AddTagDialogProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  hosts: readonly NodeAddress[] | undefined;
  onOpenChange: (open: boolean) => void;
}>;

export function AddTagDialog({ sessions, replica, hosts, onOpenChange }: AddTagDialogProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const primaryHost = hosts?.[0];
  const open = primaryHost !== undefined;

  useEffect(() => {
    if (open) {
      setQuery("");
    }
  }, [open, primaryHost]);

  const { result, previousEntries, loading } = useTagQuery(open, sessions, replica, primaryHost, query);
  const items =
    primaryHost === undefined
      ? []
      : buildTagOptions(
          replica,
          primaryHost,
          query,
          result,
          (name) => t("tag.create", name),
          previousEntries,
          <Icon glyph={Plus} size="xs" />,
        );

  const choose = (item: TagOption) => {
    if (hosts === undefined || hosts.length === 0) {
      return;
    }
    if (item.kind === "existing") {
      replica.execute(addTag, hosts, item.node);
    } else {
      replica.execute(createAndApplyTag, hosts, item.name);
    }
    onOpenChange(false);
  };

  const emptyLabel = loading
    ? t("tag.loading")
    : result?.status === "unavailable"
      ? t("tag.unavailable")
      : t("tag.empty");

  return (
    <CommandPalette
      emptyLabel={emptyLabel}
      items={items}
      label={t("tag.add")}
      leading={<Icon glyph={Hash} size="sm" />}
      onOpenChange={onOpenChange}
      onQueryChange={setQuery}
      onSelect={choose}
      open={open}
      placeholder={t("tag.addPlaceholder")}
      query={query}
      renderItem={renderNodePickerItem}
      size="sm"
    />
  );
}
