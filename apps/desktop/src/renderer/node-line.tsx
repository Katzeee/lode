// Purpose: Maps Lode node types (supertag, live search, plain, and future field/media types) to Cairn Outline bullet props from one central seam.

import type { MouseEvent, ReactNode } from "react";
import type { NodeAddress, OutlineRow } from "@lode/core";
import { Outline, type IconGlyph } from "@cairn/ui";
import { Hash, Search } from "lucide-react";
import { resolveRowBulletHues } from "./supertag-hue.ts";

export type NodeBulletKind = Readonly<{
  isSupertag: boolean;
  kind?: OutlineRow["kind"];
}>;

/** Central node-type to Cairn icon dispatcher so adding new node kinds stays in one place. */
export function nodeIconFor(node: NodeBulletKind): IconGlyph | undefined {
  return node.isSupertag ? Hash : node.kind === "search" ? Search : undefined;
}

type NodeBulletProps = Readonly<{
  node: NodeAddress;
  header: NodeBulletKind & Pick<OutlineRow, "name" | "tags">;
  reference?: boolean;
  label?: string;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  contextMenu?: ReactNode;
}>;

export function NodeBullet({ node, header, reference = false, label, onClick, contextMenu }: NodeBulletProps) {
  return (
    <Outline.Bullet
      contextMenu={contextMenu}
      hues={resolveRowBulletHues(node, header)}
      icon={nodeIconFor(header)}
      label={label}
      onClick={onClick}
      reference={reference}
    />
  );
}
