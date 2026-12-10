// Purpose: Renders the reference-aligned hairline hidden-fields disclosure above a node's visible fields with value-state icons and reveal-and-focus interaction.

import { Button, Icon, Outline } from "@cairn/ui";
import { Circle, CircleDot } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { tupleHasNonEmptyValue } from "./field-helpers.ts";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { extendPath, pathKeyOf, plainText, stableAddressKey, type TreeRow } from "./workspace-helpers.ts";

type HiddenFieldsSectionProps = Readonly<{
  parentPathKey: string;
  hiddenRows: readonly TreeRow[];
  closing: boolean;
}>;

export function HiddenFieldsSection({ parentPathKey, hiddenRows, closing }: HiddenFieldsSectionProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();

  if (hiddenRows.length === 0) {
    return null;
  }

  const open = pane.expandedHiddenSections.has(parentPathKey);
  const count = hiddenRows.length;

  const revealAndFocus = (row: TreeRow) => {
    pane.revealHiddenField(row.pathKey);
    const firstValue = pane.replica.readOutline(row.line.node).rows[0]?.node;
    if (firstValue !== undefined) {
      const valuePath = pathKeyOf(extendPath(row.path, stableAddressKey(pane.replica, firstValue)));
      pane.directFocus(firstValue, 0, undefined, valuePath);
      return;
    }
    pane.directFocus(row.line.node, 0, undefined, row.pathKey);
  };

  return (
    <Outline.HiddenSection
      disabled={closing}
      label={t("field.hiddenCount", count)}
      onOpenChange={(next) => pane.setHiddenSectionExpanded(parentPathKey, next)}
      open={open}
      toggleLabel={open ? t("field.hideHiddenCount", count) : t("field.showHiddenCount", count)}
    >
      {hiddenRows.map((row) => {
        const label = plainText(row.line.name).trim() || t("nav.untitled");
        const hasValue = tupleHasNonEmptyValue(pane.replica, row.line.node);
        return (
          <Button
            aria-label={t("field.revealHidden", label)}
            disabled={closing}
            key={row.pathKey}
            onClick={() => revealAndFocus(row)}
            size="sm"
            variant="ghost"
          >
            <Icon glyph={hasValue ? CircleDot : Circle} size="xs" />
            {label}
          </Button>
        );
      })}
    </Outline.HiddenSection>
  );
}
