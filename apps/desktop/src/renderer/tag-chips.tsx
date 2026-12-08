// Purpose: Renders the inline Supertag chips shared by outline rows and page headers.

import { addressKey, removeTag, type NodeAddress, type NodeHeader, type Workspace } from "@lode/core";
import { Chip } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { supertagHue } from "./supertag-hue.ts";
import { plainText } from "./workspace-helpers.ts";

type TagChipsProps = Readonly<{
  replica: Workspace;
  host: NodeAddress;
  tags: NodeHeader["tags"];
  canRemove: boolean;
  compact?: boolean;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
}>;

export function TagChips({ replica, host, tags, canRemove, compact = false, closing, onOpenNode }: TagChipsProps) {
  const { t } = useI18n();
  if (tags.length === 0) {
    return null;
  }
  return (
    <>
      {tags.map((tag) => {
        const name = plainText(tag.name);
        return (
          <Chip
            compact={compact}
            disabled={closing}
            hue={supertagHue(tag.node, name)}
            inline
            key={addressKey(tag.node)}
            onRemove={
              !compact && canRemove && !closing ? () => void replica.execute(removeTag, [host], tag.node) : undefined
            }
            onSelect={() => onOpenNode(tag.node)}
            prefix="#"
            removeLabel={t("tag.remove", name)}
          >
            {name}
          </Chip>
        );
      })}
    </>
  );
}
