// Purpose: Builds presentation-layer page breadcrumbs from a node's ancestor chain, hiding anonymous wrapper tuples and prefixing Supertags.

import { sameAddress, type NodeAddress, type NodeHeader, type NodeId, type Workspace } from "@lode/core";
import type { BreadcrumbItem } from "@cairn/ui";
import type { Locale, Translator } from "../i18n/types.ts";
import { nodeDisplayLabel } from "./journal-format.ts";

/** Returns `true` when `owner` is the anonymous wrapper tuple whose definition is `node`. */
export function isFieldWrapperAncestor(
  replica: Workspace,
  node: NodeAddress,
  nodeHeader: NodeHeader,
  owner: NodeId | undefined,
): boolean {
  return (
    nodeHeader.isFieldDefinition && owner !== undefined && sameAddress(replica.readNodeHeader(owner).definition, node)
  );
}

export function buildPageBreadcrumbs(
  replica: Workspace,
  root: NodeAddress,
  rootHeader: NodeHeader,
  ancestors: readonly NodeId[],
  isSchemaRoot: boolean,
  isTrashRoot: boolean,
  locale: Locale,
  t: Translator,
  onOpenNode: (node: NodeAddress) => void,
): readonly BreadcrumbItem[] {
  const homeCrumb: BreadcrumbItem = {
    label: nodeDisplayLabel(replica, replica.system.home, locale, t, "compact"),
    onSelect: () => onOpenNode(replica.system.home),
    current: false,
  };
  const displayAncestors = isFieldWrapperAncestor(replica, root, rootHeader, ancestors.at(-1))
    ? ancestors.slice(0, -1)
    : ancestors;
  if (displayAncestors.length === 0) {
    return isSchemaRoot || isTrashRoot ? [homeCrumb] : [];
  }
  const needsHomePrefix =
    sameAddress(displayAncestors[0], replica.system.schema) || sameAddress(displayAncestors[0], replica.system.trash);
  return [
    ...(needsHomePrefix ? [homeCrumb] : []),
    ...displayAncestors.map((ancestor) => {
      const header = replica.readNodeHeader(ancestor);
      const baseLabel = nodeDisplayLabel(replica, ancestor, locale, t, "compact");
      const label = header.isSupertag ? t("outline.tag", baseLabel) : baseLabel;
      return {
        label,
        onSelect: () => onOpenNode(ancestor),
        current: false,
      };
    }),
  ];
}
