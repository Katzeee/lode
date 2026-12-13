// Purpose: Renders the reference-aligned hidden-fields strip above visible fields, registering its toggle and reveal buttons as PaneAuxSites.

import { Button, Icon, Outline } from "@cairn/ui";
import { CirclePlus, Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { HiddenFieldItem } from "./hidden-fields-state.ts";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { PaneSiteHost } from "./pane-site-host.tsx";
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
    const firstValue = replica.readOutline(item.line.node).rows[0]?.node;
    if (firstValue !== undefined) {
      const valuePath = pathKeyOf(extendPath(item.path, stableAddressKey(replica, firstValue)));
      pane.directFocus(firstValue, 0, undefined, valuePath, {
        key: stableAddressKey(replica, item.line.node),
        pathKey: item.pathKey,
      });
      return;
    }
    pane.directFocus(item.line.node, 0, undefined, item.pathKey);
  };

  const section = (
    <Outline.HiddenSection
      collapsible={collapseHiddenFields}
      disabled={closing}
      label={t("field.hiddenCount", count)}
      onOpenChange={(next) => pane.setHiddenSectionExpanded(parentPathKey, next)}
      open={open}
      toggleLabel={open ? t("field.hideHiddenCount", count) : t("field.showHiddenCount", count)}
    >
      {hiddenItems.map((item, index) => {
        const label = plainText(item.line.name).trim() || t("nav.untitled");
        return (
          <PaneSiteHost
            closing={closing}
            inline
            key={item.fieldKey}
            onActivate={() => revealAndFocus(item)}
            site={{
              siteKey: `${parentPathKey}/__hidden:${item.fieldKey}__`,
              anchorPathKey: parentPathKey,
              placement: "before-children",
              stripGroup: "hidden-items",
              kind: "hidden-field",
              order: index + 1,
            }}
          >
            <Button
              aria-label={t("field.revealHidden", label)}
              disabled={closing}
              onClick={() => revealAndFocus(item)}
              size="sm"
              variant="ghost"
            >
              <Icon glyph={item.hasValue ? CirclePlus : Plus} size="xs" />
              {label}
            </Button>
          </PaneSiteHost>
        );
      })}
    </Outline.HiddenSection>
  );

  if (!collapseHiddenFields) {
    return section;
  }

  return (
    <PaneSiteHost
      closing={closing}
      onActivate={() => pane.setHiddenSectionExpanded(parentPathKey, !open)}
      site={{
        siteKey: `${parentPathKey}/__hidden-toggle__`,
        anchorPathKey: parentPathKey,
        placement: "before-children",
        stripGroup: "hidden-toggle",
        kind: "hidden-field",
        order: 0,
      }}
    >
      {section}
    </PaneSiteHost>
  );
}
