// Purpose: Renders clickable and removable `#tag` badges shared across outline rows and page headers.

import { addressKey, removeTag, type NodeAddress, type NodeHeader, type Workspace } from "@lode/core";
import { Badge } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { badgeColorProps, supertagHue } from "./supertag-hue.ts";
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
        const color = badgeColorProps(supertagHue(tag.node, name));
        return (
          <Badge
            {...color}
            disabled={closing}
            key={addressKey(tag.node)}
            onRemove={canRemove && !closing ? () => void replica.execute(removeTag, [host], tag.node) : undefined}
            onSelect={() => onOpenNode(tag.node)}
            prefix="#"
            removeLabel={t("tag.remove", name)}
            variant="subtle"
          >
            {name}
          </Badge>
        );
      })}
    </>
  );
}
