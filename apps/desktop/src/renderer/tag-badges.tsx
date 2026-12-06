// Purpose: Renders clickable and removable `#tag` badges shared across outline rows and page headers.

import { addressKey, removeTag, type NodeAddress, type NodeHeader, type Workspace } from "@lode/core";
import { Badge } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { plainText } from "./workspace-helpers.ts";

type TagBadgesProps = Readonly<{
  replica: Workspace;
  host: NodeAddress;
  tags: NodeHeader["tags"];
  canRemove: boolean;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
}>;

export function TagBadges({ replica, host, tags, canRemove, closing, onOpenNode }: TagBadgesProps) {
  const { t } = useI18n();
  if (tags.length === 0) {
    return null;
  }
  return (
    <>
      {tags.map((tag) => {
        const name = plainText(tag.name);
        return (
          <Badge
            disabled={closing}
            key={addressKey(tag.node)}
            onRemove={canRemove && !closing ? () => void replica.execute(removeTag, [host], tag.node) : undefined}
            onSelect={() => onOpenNode(tag.node)}
            removeLabel={t("tag.remove", name)}
            size="sm"
            tone="accent"
          >
            {t("outline.tag", name)}
          </Badge>
        );
      })}
    </>
  );
}
