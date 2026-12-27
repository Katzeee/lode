// Purpose: Maps Lode node types (supertag, live search, field/tuple, plain) to Cairn Outline bullet props from one central seam.

import type { MouseEvent, ReactNode } from "react";
import type { FieldDataType, NodeAddress, OutlineRow } from "@lode/core/client";
import { Outline, type IconGlyph } from "@cairn/ui";
import { Hash, Search } from "lucide-react";
import { fieldDataTypeIcon } from "./field-helpers.ts";
import { resolveRowBulletHues } from "./supertag-hue.ts";

export type NodeBulletKind = Readonly<{
  isSupertag: boolean;
  isFieldDefinition?: boolean;
  kind?: OutlineRow["kind"];
  fieldDataType?: FieldDataType;
}>;

/** Central node-type to Cairn icon dispatcher so adding new node kinds stays in one place. */
export function nodeIconFor(node: NodeBulletKind): IconGlyph | undefined {
  if (node.isSupertag) {
    return Hash;
  }
  if (node.kind === "search") {
    return Search;
  }
  return node.kind === "tuple" || node.isFieldDefinition ? fieldDataTypeIcon(node.fieldDataType) : undefined;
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
