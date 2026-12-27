// Purpose: Renders any command placement from the unified Command Registry lazily into Cairn ContextMenu or DropdownMenu parts.

import { Fragment, useMemo, type ReactNode } from "react";
import { ContextMenu, DropdownMenu, Icon } from "@cairn/ui";
import { Check } from "lucide-react";
import { useEditorQuery } from "../use-editor-query.ts";
import { resolveMenuGroups } from "./registry.ts";
import { buildCommandTargetMetaQuery, type CommandContext, type CommandPlacement } from "./types.ts";

type CommandMenuItemsProps = Readonly<{
  placement: CommandPlacement;
  getContext: () => CommandContext;
  surface?: "context" | "dropdown";
}>;

export function CommandMenuItems({ placement, getContext, surface = "context" }: CommandMenuItemsProps): ReactNode {
  const baseCtx = getContext();
  const metaQuery = useMemo(() => buildCommandTargetMetaQuery(baseCtx), [baseCtx]);
  const meta = useEditorQuery(baseCtx.replica, metaQuery);
  const ctx = meta === undefined ? baseCtx : { ...baseCtx, meta };
  const groups = resolveMenuGroups(placement, ctx);
  const Menu = surface === "dropdown" ? DropdownMenu : ContextMenu;

  return (
    <>
      {groups.map((group, groupIndex) => (
        <Fragment key={group[0]!.group}>
          {groupIndex > 0 && <Menu.Separator />}
          {group.map((entry) => {
            if (entry.kind === "sub") {
              return (
                <Menu.Sub key={entry.id}>
                  <Menu.SubTrigger disabled={entry.disabled}>
                    {entry.icon !== undefined && <Icon glyph={entry.icon} size="sm" />}
                    {entry.label}
                  </Menu.SubTrigger>
                  <Menu.SubContent>
                    {entry.items.map((sub) => (
                      <Menu.Item
                        disabled={sub.disabled}
                        key={sub.id}
                        onSelect={sub.run}
                        variant={sub.destructive ? "destructive" : undefined}
                      >
                        {sub.checked === true ? (
                          <Icon glyph={Check} size="sm" />
                        ) : (
                          sub.icon !== undefined && <Icon glyph={sub.icon} size="sm" />
                        )}
                        {sub.label}
                      </Menu.Item>
                    ))}
                  </Menu.SubContent>
                </Menu.Sub>
              );
            }
            return (
              <Menu.Item
                disabled={entry.disabled}
                key={entry.id}
                onSelect={entry.run}
                shortcut={entry.shortcut}
                variant={entry.destructive ? "destructive" : undefined}
              >
                {entry.icon !== undefined && <Icon glyph={entry.icon} size="sm" />}
                {entry.label}
              </Menu.Item>
            );
          })}
        </Fragment>
      ))}
    </>
  );
}
