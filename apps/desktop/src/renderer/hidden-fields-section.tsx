// Purpose: Renders the reference-aligned hidden-fields strip above visible fields, registering its toggle and reveal buttons as PaneAuxSites.

import { addressKey } from "@lode/core/client";
import { Button, Icon, Outline } from "@cairn/ui";
import { CirclePlus, Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { HiddenFieldItem } from "./hidden-fields-state.ts";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { PaneSiteHost } from "./pane-site-host.tsx";
import { useUiPreferences } from "./ui-preferences.ts";
import { extendPath, pathKeyOf, plainText } from "./workspace-helpers.ts";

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
    void replica
      .query({ kind: "fieldValue", tupleAddress: item.line.node })
      .then((fv) => {
        if (fv.isVertical) {
          pane.setExpanded(item.pathKey, true);
        }
        const firstValue = fv.outline.rows[0]?.node;
        const tupleKey = fv.stableIds[addressKey(item.line.node)] ?? item.path.at(-1) ?? "";
        if (firstValue !== undefined) {
          const firstValueKey = fv.stableIds[addressKey(firstValue)];
          if (firstValueKey !== undefined) {
            const valuePath = pathKeyOf(extendPath(item.path, firstValueKey));
            pane.directFocus(firstValue, 0, undefined, valuePath, {
              key: tupleKey,
              pathKey: item.pathKey,
            });
            return;
          }
        }
        pane.directFocus(item.line.node, 0, undefined, item.pathKey);
      })
      .catch(() => {
        pane.directFocus(item.line.node, 0, undefined, item.pathKey);
      });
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
