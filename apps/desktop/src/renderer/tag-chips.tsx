// Purpose: Renders the inline Supertag chips shared by outline rows and page headers, registering row chips as focusable PaneAuxSites.

import { addressKey, removeTag, type NodeAddress, type NodeHeader, type Workspace } from "@lode/core";
import { Chip } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { paneSlotSiteKey } from "./pane-navigation.ts";
import { PaneSiteHost } from "./pane-site-host.tsx";
import { supertagHue } from "./supertag-hue.ts";
import { plainText } from "./workspace-helpers.ts";

type TagChipsProps = Readonly<{
  replica: Workspace;
  host: NodeAddress;
  hostRowPathKey?: string;
  tags: NodeHeader["tags"];
  canRemove: boolean;
  compact?: boolean;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
}>;

type PaneTagChipProps = Readonly<{
  hostRowPathKey: string;
  tagKey: string;
  order: number;
  closing: boolean;
  onActivate: () => void;
  onRemove?: () => void;
  children: React.ReactNode;
}>;

function PaneTagChip({ hostRowPathKey, tagKey, order, closing, onActivate, onRemove, children }: PaneTagChipProps) {
  const host = useCommandHost();
  const pane = useNodeTreePane();
  const slot = `tag:${tagKey}` as const;
  const handleRemove =
    onRemove === undefined
      ? undefined
      : () => {
          onRemove();
          const clampNormal = host.vimHost.enabled && host.vimHost.getMode() !== "insert";
          pane.focusPath(hostRowPathKey, Number.MAX_SAFE_INTEGER, undefined, { clampNormal });
        };
  return (
    <PaneSiteHost
      closing={closing}
      inline
      onActivate={onActivate}
      onRemove={handleRemove}
      site={{
        siteKey: paneSlotSiteKey(hostRowPathKey, slot),
        anchorPathKey: hostRowPathKey,
        placement: "side-slot",
        slot,
        kind: "tag",
        order,
      }}
    >
      {children}
    </PaneSiteHost>
  );
}

export function TagChips({
  replica,
  host,
  hostRowPathKey,
  tags,
  canRemove,
  compact = false,
  closing,
  onOpenNode,
}: TagChipsProps) {
  const { t } = useI18n();
  if (tags.length === 0) {
    return null;
  }
  return (
    <>
      {tags.map((tag, index) => {
        const tagKey = addressKey(tag.node);
        const name = plainText(tag.name);
        const remove =
          !compact && canRemove && !closing ? () => void replica.execute(removeTag, [host], tag.node) : undefined;
        const chip = (
          <Chip
            compact={compact}
            disabled={closing}
            hue={supertagHue(tag.node, name)}
            inline
            key={hostRowPathKey === undefined ? tagKey : undefined}
            onRemove={remove}
            onSelect={() => onOpenNode(tag.node)}
            prefix="#"
            removeLabel={t("tag.remove", name)}
          >
            {name}
          </Chip>
        );
        if (hostRowPathKey === undefined) {
          return chip;
        }
        return (
          <PaneTagChip
            closing={closing}
            hostRowPathKey={hostRowPathKey}
            key={tagKey}
            onActivate={() => onOpenNode(tag.node)}
            onRemove={remove}
            order={index}
            tagKey={tagKey}
          >
            {chip}
          </PaneTagChip>
        );
      })}
    </>
  );
}
