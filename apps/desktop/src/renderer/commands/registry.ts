// Purpose: Composes the single declarative Command Registry and resolves menu groups, Command Line search results, and direct execution.

import type { IconGlyph } from "@cairn/ui";
import type { MessageKey, Translator } from "../../i18n/index.ts";
import { formatShortcut } from "../keybindings.ts";
import {
  formatSubcommandLabel,
  renderLabelSpec,
  scoreCommandCandidates,
  specMessageKey,
  type MatchedCommandAlias,
} from "./command-search.ts";
import { DEBUG_COMMANDS } from "./debug-commands.ts";
import { DONE_AND_FIELD_COMMANDS } from "./done-commands.ts";
import { FIELD_AND_SEARCH_COMMANDS } from "./field-search-commands.ts";
import { HIDDEN_FIELD_COMMANDS } from "./hidden-field-commands.ts";
import { HOMEPAGE_COMMANDS } from "./homepage-commands.ts";
import { MOVE_COMMANDS } from "./move-commands.ts";
import { NAVIGATION_COMMANDS } from "./navigation-commands.ts";
import { OUTLINE_COMMANDS } from "./outline-commands.ts";
import { REFERENCE_COMMANDS } from "./reference-commands.ts";
import { TAG_COMMANDS } from "./tag-commands.ts";
import type { CommandContext, CommandDefinition, CommandGroup, CommandPlacement, RegistryCommandId } from "./types.ts";
import { VIEW_COMMANDS } from "./view-commands.ts";

export { renderLabelSpec, type MatchedCommandAlias };

export const COMMAND_GROUPS: readonly CommandGroup[] = [
  "navigation",
  "selection",
  "outline",
  "done",
  "fields",
  "tags",
  "reference",
  "view",
  "danger",
  "debug",
];

/** Single declarative table of desktop commands shared across menus, shortcuts, and Cmd+K Command Line. */
export const COMMAND_REGISTRY: readonly CommandDefinition[] = [
  ...NAVIGATION_COMMANDS,
  ...OUTLINE_COMMANDS,
  ...MOVE_COMMANDS,
  ...DONE_AND_FIELD_COMMANDS,
  ...FIELD_AND_SEARCH_COMMANDS,
  ...HIDDEN_FIELD_COMMANDS,
  ...TAG_COMMANDS,
  ...REFERENCE_COMMANDS,
  ...VIEW_COMMANDS,
  ...HOMEPAGE_COMMANDS,
  ...DEBUG_COMMANDS,
];

const BY_ID: ReadonlyMap<RegistryCommandId, CommandDefinition> = new Map(
  COMMAND_REGISTRY.map((definition) => [definition.id, definition]),
);

export function isRegistryCommandId(id: string): id is RegistryCommandId {
  return BY_ID.has(id as RegistryCommandId);
}

export type ResolvedMenuSubItem = Readonly<{
  id: string;
  label: string;
  icon?: IconGlyph;
  checked?: boolean;
  disabled?: boolean;
  destructive?: boolean;
  run: () => void;
}>;

export type ResolvedMenuItem =
  | Readonly<{
      kind: "item";
      id: string;
      group: CommandGroup;
      label: string;
      icon?: IconGlyph;
      shortcut?: string;
      disabled: boolean;
      destructive: boolean;
      run: () => void;
    }>
  | Readonly<{
      kind: "sub";
      id: string;
      group: CommandGroup;
      label: string;
      icon?: IconGlyph;
      disabled: boolean;
      items: readonly ResolvedMenuSubItem[];
    }>;

export type ResolvedCommandLineItem = Readonly<{
  id: string;
  /** Stable action key recorded in local Command Line Frecency (free of dynamic offsets or entity IDs). */
  frecencyKey: string;
  group: CommandGroup;
  label: string;
  icon?: IconGlyph;
  shortcut?: string;
  disabled: boolean;
  destructive: boolean;
  tier: number;
  score: number;
  /** UTF-16 character indices in `label` matched directly (literal/acronym hits). */
  highlightPositions: readonly number[];
  /** Secondary locale label or conceptual synonym that produced the winning match (rendered in muted parentheses). */
  matchedAlias?: MatchedCommandAlias;
  run: () => void;
}>;

function resolveIcon(def: CommandDefinition, ctx: CommandContext): IconGlyph | undefined {
  return def.iconFor !== undefined ? def.iconFor(ctx) : def.icon;
}

function resolveDestructive(def: CommandDefinition, ctx: CommandContext): boolean {
  return typeof def.destructive === "function" ? def.destructive(ctx) : def.destructive === true;
}

/** Resolves grouped menu items for any menu surface (`row-menu`, `header-menu`, `sidebar-menu`, `homepage-tab-menu`). */
export function resolveMenuGroups(
  placement: CommandPlacement,
  ctx: CommandContext,
): readonly (readonly ResolvedMenuItem[])[] {
  const byGroup = new Map<CommandGroup, ResolvedMenuItem[]>();
  for (const def of COMMAND_REGISTRY) {
    if (!def.placements.includes(placement) || !def.when(ctx)) {
      continue;
    }
    const bucket = byGroup.get(def.group) ?? [];
    if (def.expandItems !== undefined) {
      for (const item of def.expandItems(ctx)) {
        bucket.push({
          kind: "item",
          id: item.id,
          group: def.group,
          label: renderLabelSpec(item.label, ctx.t),
          icon: item.icon,
          disabled: item.disabled === true,
          destructive: item.destructive === true,
          run: item.run,
        });
      }
    } else if (def.subcommands !== undefined) {
      const subItems = def.subcommands(ctx).map<ResolvedMenuSubItem>((item) => ({
        id: item.id,
        label: renderLabelSpec(item.label, ctx.t),
        icon: item.icon,
        checked: item.checked,
        disabled: item.disabled,
        destructive: item.destructive,
        run: item.run,
      }));
      if (subItems.length > 0) {
        bucket.push({
          kind: "sub",
          id: def.id,
          group: def.group,
          label: renderLabelSpec(def.label(ctx), ctx.t),
          icon: resolveIcon(def, ctx),
          disabled: def.disabled?.(ctx) === true,
          items: subItems,
        });
      }
    } else if (def.run !== undefined) {
      const run = def.run;
      const shortcut = def.shortcutId === undefined ? undefined : formatShortcut(def.shortcutId) || undefined;
      bucket.push({
        kind: "item",
        id: def.id,
        group: def.group,
        label: renderLabelSpec(def.label(ctx), ctx.t),
        icon: resolveIcon(def, ctx),
        shortcut,
        disabled: def.disabled?.(ctx) === true,
        destructive: resolveDestructive(def, ctx),
        run: () => run(ctx),
      });
    }
    if (bucket.length > 0) {
      byGroup.set(def.group, bucket);
    }
  }
  return COMMAND_GROUPS.flatMap((group) => {
    const items = byGroup.get(group);
    return items !== undefined && items.length > 0 ? [items] : [];
  });
}

/** Resolves flat, searchable commands for the Cmd+K Command Line across all loaded locales with fuzzy scoring and Frecency. */
export function resolveCommandLineItems(
  ctx: CommandContext,
  query: string,
  now: number = Date.now(),
): ResolvedCommandLineItem[] {
  const trimmed = query.trim();
  const isQueryEmpty = trimmed === "";
  const activeLocale = ctx.t.locale;
  const results: { order: number; item: ResolvedCommandLineItem }[] = [];
  let order = 0;

  const pushMatched = (
    base: Omit<ResolvedCommandLineItem, "tier" | "score" | "highlightPositions" | "matchedAlias">,
    renderForLocale: (t: Translator) => string,
    synonymKeys: readonly MessageKey[],
  ) => {
    if (isQueryEmpty) {
      results.push({ order: order++, item: { ...base, tier: 0, score: 1, highlightPositions: [] } });
      return;
    }
    const match = scoreCommandCandidates(
      trimmed,
      activeLocale,
      base.label,
      renderForLocale,
      synonymKeys,
      base.frecencyKey,
      now,
    );
    if (match !== undefined) {
      results.push({
        order: order++,
        item: {
          ...base,
          tier: match.tier,
          score: match.score,
          highlightPositions: match.highlightPositions,
          matchedAlias: match.matchedAlias,
        },
      });
    }
  };

  for (const def of COMMAND_REGISTRY) {
    if (!def.placements.includes("command-line") || !def.when(ctx)) {
      continue;
    }
    if (def.expandItems !== undefined) {
      for (const item of def.expandItems(ctx)) {
        pushMatched(
          {
            id: item.id,
            frecencyKey: item.frecencyKey ?? item.id,
            group: def.group,
            label: renderLabelSpec(item.label, ctx.t),
            icon: item.icon,
            disabled: item.disabled === true,
            destructive: item.destructive === true,
            run: item.run,
          },
          (t) => renderLabelSpec(item.label, t),
          [specMessageKey(item.label)],
        );
      }
    } else if (def.subcommands !== undefined) {
      const parentSpec = def.label(ctx);
      const parentKey = specMessageKey(parentSpec);
      for (const item of def.subcommands(ctx)) {
        const itemKey = specMessageKey(item.label);
        pushMatched(
          {
            id: item.id,
            frecencyKey: item.frecencyKey ?? item.id,
            group: def.group,
            label: formatSubcommandLabel(parentSpec, item.label, ctx.t),
            icon: item.icon ?? resolveIcon(def, ctx),
            disabled: item.disabled === true || def.disabled?.(ctx) === true,
            destructive: item.destructive === true,
            run: item.run,
          },
          (t) => formatSubcommandLabel(parentSpec, item.label, t),
          itemKey === parentKey ? [itemKey] : [itemKey, parentKey],
        );
      }
    } else if (def.run !== undefined) {
      const spec = def.label(ctx);
      const run = def.run;
      const shortcut = def.shortcutId === undefined ? undefined : formatShortcut(def.shortcutId) || undefined;
      pushMatched(
        {
          id: def.id,
          frecencyKey: def.id,
          group: def.group,
          label: renderLabelSpec(spec, ctx.t),
          icon: resolveIcon(def, ctx),
          shortcut,
          disabled: def.disabled?.(ctx) === true,
          destructive: resolveDestructive(def, ctx),
          run: () => run(ctx),
        },
        (t) => renderLabelSpec(spec, t),
        [specMessageKey(spec)],
      );
    }
  }

  if (!isQueryEmpty) {
    results.sort((a, b) => b.item.tier - a.item.tier || b.item.score - a.item.score || a.order - b.order);
  }
  return results.map((entry) => entry.item);
}

/** Runs a registered command directly by ID if allowed and enabled in `ctx`. */
export function executeRegistryCommand(id: RegistryCommandId, ctx: CommandContext): boolean {
  const def = BY_ID.get(id);
  if (def === undefined || def.run === undefined || !def.when(ctx) || def.disabled?.(ctx) === true) {
    return false;
  }
  def.run(ctx);
  return true;
}
