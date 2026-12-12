// Purpose: Builds presentation-layer page breadcrumbs from a node's ancestor chain, hiding anonymous wrapper tuples, labeling field config containers, and prefixing Supertags.

import { sameAddress, type NodeAddress, type NodeHeader, type NodeId, type Workspace } from "@lode/core";
import type { BreadcrumbItem } from "@cairn/ui";
import type { Locale, Translator } from "../i18n/types.ts";
import { nodeDisplayLabel } from "./journal-format.ts";

/** Returns `true` when `owner` is the anonymous wrapper tuple whose definition is `child`. */
export function isFieldWrapperAncestor(
  replica: Workspace,
  child: NodeAddress,
  childHeader: NodeHeader,
  owner: NodeId | undefined,
): boolean {
  return (
    childHeader.isFieldDefinition && owner !== undefined && sameAddress(replica.readNodeHeader(owner).definition, child)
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
  const ancestorHeaders = ancestors.map((ancestor) => replica.readNodeHeader(ancestor));
  const displayEntries: { id: NodeId; header: NodeHeader }[] = [];
  for (let index = 0; index < ancestors.length; index += 1) {
    const ancestor = ancestors[index]!;
    const child: NodeAddress = index + 1 < ancestors.length ? ancestors[index + 1]! : root;
    const childHeader = index + 1 < ancestors.length ? ancestorHeaders[index + 1]! : rootHeader;
    if (isFieldWrapperAncestor(replica, child, childHeader, ancestor)) {
      continue;
    }
    displayEntries.push({ id: ancestor, header: ancestorHeaders[index]! });
  }
  if (displayEntries.length === 0) {
    return isSchemaRoot || isTrashRoot || sameAddress(root, replica.system.library) ? [homeCrumb] : [];
  }
  const firstId = displayEntries[0]!.id;
  const needsHomePrefix =
    sameAddress(firstId, replica.system.schema) ||
    sameAddress(firstId, replica.system.trash) ||
    sameAddress(firstId, replica.system.library);
  return [
    ...(needsHomePrefix ? [homeCrumb] : []),
    ...displayEntries.map(({ id: ancestor, header }): BreadcrumbItem => {
      if (header.containerRole === "options") {
        return { label: t("field.optionsBreadcrumb"), current: false };
      }
      if (header.containerRole === "optionSources") {
        return { label: t("field.optionSourcesBreadcrumb"), current: false };
      }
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
