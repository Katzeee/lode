// Purpose: Renders the reference-aligned hidden-fields strip above visible fields (inline buttons by default, hairline disclosure when `collapseHiddenFields` is enabled).

import { DEFAULT_FIELD_CONFIG } from "@lode/core";
import { Button, Icon, Outline } from "@cairn/ui";
import { CirclePlus, Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { HiddenFieldItem } from "./hidden-fields-state.ts";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { useUiPreferences } from "./ui-preferences.ts";
import { extendPath, pathKeyOf, plainText, stableAddressKey } from "./workspace-helpers.ts";

type HiddenFieldsSectionProps = Readonly<{
  parentPathKey: string;
  hiddenItems: readonly HiddenFieldItem[];
  closing: boolean;
}>;

export function HiddenFieldsSection({ parentPathKey, hiddenItems, closing }: HiddenFieldsSectionProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const { collapseHiddenFields } = useUiPreferences();

  if (hiddenItems.length === 0) {
    return null;
  }

  const open = pane.hiddenFields.isSectionExpanded(parentPathKey);
  const count = hiddenItems.length;

  const revealAndFocus = (item: HiddenFieldItem) => {
    const { replica } = pane;
    pane.showHiddenField(parentPathKey, item.fieldKey);
    if (replica.isTupleVertical(item.line.node)) {
      pane.setExpanded(item.pathKey, true);
    }
    const config =
      item.line.definition === undefined ? DEFAULT_FIELD_CONFIG : replica.readFieldConfig(item.line.definition);
    const firstValue = replica.readOutline(item.line.node).rows[0]?.node;
    if (firstValue !== undefined && config.dataType !== "checkbox") {
      const valuePath = pathKeyOf(extendPath(item.path, stableAddressKey(replica, firstValue)));
      pane.directFocus(firstValue, 0, undefined, valuePath);
      return;
    }
    pane.directFocus(item.line.node, 0, undefined, item.pathKey);
  };

  return (
    <Outline.HiddenSection
      collapsible={collapseHiddenFields}
      disabled={closing}
      label={t("field.hiddenCount", count)}
      onOpenChange={(next) => pane.setHiddenSectionExpanded(parentPathKey, next)}
      open={open}
      toggleLabel={open ? t("field.hideHiddenCount", count) : t("field.showHiddenCount", count)}
    >
      {hiddenItems.map((item) => {
        const label = plainText(item.line.name).trim() || t("nav.untitled");
        return (
          <Button
            aria-label={t("field.revealHidden", label)}
            disabled={closing}
            key={item.fieldKey}
            onClick={() => revealAndFocus(item)}
            size="sm"
            variant="ghost"
          >
            <Icon glyph={item.hasValue ? CirclePlus : Plus} size="xs" />
            {label}
          </Button>
        );
      })}
    </Outline.HiddenSection>
  );
}
