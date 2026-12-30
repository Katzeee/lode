// Purpose: Builds presentation-layer page breadcrumbs purely from daemon-supplied ancestor info, hiding anonymous wrapper tuples and prefixing Supertags.

import { sameAddress, type NodeAddress, type NodeHeader, type SystemNodes } from "@lode/core/client";
import type { EditorAncestorInfo } from "@lode/protocol";
import type { BreadcrumbItem } from "@cairn/ui";
import type { Locale, Translator } from "../i18n/types.ts";
import { nodeDisplayLabel } from "./journal-format.ts";

/** Returns `true` when `ownerHeader` is the anonymous wrapper tuple whose definition is `child`. */
export function isFieldWrapperAncestor(
  child: NodeAddress,
  childHeader: NodeHeader,
  ownerHeader: NodeHeader | undefined,
): boolean {
  return (
    childHeader.isFieldDefinition && ownerHeader?.definition !== undefined && sameAddress(ownerHeader.definition, child)
  );
}

export function buildPageBreadcrumbs(
  system: SystemNodes,
  homeName: NodeHeader["name"],
  root: NodeAddress,
  rootHeader: NodeHeader,
  ancestors: readonly EditorAncestorInfo[],
  isSchemaRoot: boolean,
  isTrashRoot: boolean,
  locale: Locale,
  t: Translator,
  onOpenNode: (node: NodeAddress) => void,
): readonly BreadcrumbItem[] {
  const homeCrumb: BreadcrumbItem = {
    label: nodeDisplayLabel(system, system.home, homeName, undefined, locale, t, "compact"),
    onSelect: () => onOpenNode(system.home),
    current: false,
  };
  const displayEntries: EditorAncestorInfo[] = [];
  for (let index = 0; index < ancestors.length; index += 1) {
    const ancestor = ancestors[index]!;
    const next = ancestors[index + 1];
    const child: NodeAddress = next !== undefined ? next.node : root;
    const childHeader = next !== undefined ? next.header : rootHeader;
    if (isFieldWrapperAncestor(child, childHeader, ancestor.header)) {
      continue;
    }
    displayEntries.push(ancestor);
  }
  if (displayEntries.length === 0) {
    return isSchemaRoot || isTrashRoot || sameAddress(root, system.library) || sameAddress(root, system.settings)
      ? [homeCrumb]
      : [];
  }
  const firstId = displayEntries[0]!.node;
  const needsHomePrefix =
    sameAddress(firstId, system.schema) ||
    sameAddress(firstId, system.trash) ||
    sameAddress(firstId, system.library) ||
    sameAddress(firstId, system.settings);
  return [
    ...(needsHomePrefix ? [homeCrumb] : []),
    ...displayEntries.map(({ node: ancestor, header, journalDate }): BreadcrumbItem => {
      if (header.containerRole === "options") {
        return { label: t("field.optionsBreadcrumb"), current: false };
      }
      if (header.containerRole === "optionSources") {
        return { label: t("field.optionSourcesBreadcrumb"), current: false };
      }
      const baseLabel = nodeDisplayLabel(system, ancestor, header.name, journalDate, locale, t, "compact");
      const label = header.isSupertag ? t("outline.tag", baseLabel) : baseLabel;
      return {
        label,
        onSelect: () => onOpenNode(ancestor),
        current: false,
      };
    }),
  ];
}
