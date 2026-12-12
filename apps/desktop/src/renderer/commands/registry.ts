// Purpose: Composes the single declarative Command Registry and resolves menu groups, Command Line search results, and direct execution.

import type { IconGlyph } from "@cairn/ui";
import { formatShortcut } from "../keybindings.ts";
import { DEBUG_COMMANDS } from "./debug-commands.ts";
import { DONE_AND_FIELD_COMMANDS } from "./done-commands.ts";
import { FIELD_AND_SEARCH_COMMANDS } from "./field-search-commands.ts";
import { HIDDEN_FIELD_COMMANDS } from "./hidden-field-commands.ts";
import { HOMEPAGE_COMMANDS } from "./homepage-commands.ts";
import { NAVIGATION_COMMANDS } from "./navigation-commands.ts";
import { OUTLINE_COMMANDS } from "./outline-commands.ts";
import { REFERENCE_COMMANDS } from "./reference-commands.ts";
import { TAG_COMMANDS } from "./tag-commands.ts";
import type {
  CommandContext,
  CommandDefinition,
  CommandGroup,
  CommandPlacement,
  CommandSubItem,
  RegistryCommandId,
} from "./types.ts";
import { VIEW_COMMANDS } from "./view-commands.ts";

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
      items: readonly CommandSubItem[];
    }>;

export type ResolvedCommandLineItem = Readonly<{
  id: string;
  group: CommandGroup;
  label: string;
  icon?: IconGlyph;
  shortcut?: string;
  disabled: boolean;
  destructive: boolean;
  score: number;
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
          label: item.label,
          icon: item.icon,
          disabled: item.disabled === true,
          destructive: item.destructive === true,
          run: item.run,
        });
      }
    } else if (def.subcommands !== undefined) {
      const subItems = def.subcommands(ctx);
      if (subItems.length > 0) {
        bucket.push({
          kind: "sub",
          id: def.id,
          group: def.group,
          label: def.label(ctx),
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
        label: def.label(ctx),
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

function matchScore(query: string, label: string, keywords: readonly string[]): number {
  const q = query.trim().toLowerCase();
  if (q === "") {
    return 1;
  }
  const normalizedLabel = label.toLowerCase();
  if (normalizedLabel === q) {
    return 100;
  }
  if (normalizedLabel.startsWith(q)) {
    return 80;
  }
  if (normalizedLabel.includes(q)) {
    return 60;
  }
  if (keywords.some((kw) => kw.toLowerCase().includes(q))) {
    return 50;
  }
  const terms = q.split(/\s+/).filter(Boolean);
  const haystack = `${normalizedLabel} ${keywords.join(" ").toLowerCase()}`;
  return terms.every((term) => haystack.includes(term)) ? 40 : 0;
}

/** Resolves flat, searchable commands for the Cmd+K Command Line, expanding dynamic subcommands. */
export function resolveCommandLineItems(ctx: CommandContext, query: string): ResolvedCommandLineItem[] {
  const results: ResolvedCommandLineItem[] = [];
  for (const def of COMMAND_REGISTRY) {
    if (!def.placements.includes("command-line") || !def.when(ctx)) {
      continue;
    }
    const baseKeywords = def.keywords?.(ctx) ?? [];
    if (def.expandItems !== undefined) {
      for (const item of def.expandItems(ctx)) {
        const score = matchScore(query, item.label, [...baseKeywords, ...(item.keywords ?? [])]);
        if (score > 0) {
          results.push({
            id: item.id,
            group: def.group,
            label: item.label,
            icon: item.icon,
            disabled: item.disabled === true,
            destructive: item.destructive === true,
            score,
            run: item.run,
          });
        }
      }
    } else if (def.subcommands !== undefined) {
      const parentLabel = def.label(ctx);
      for (const item of def.subcommands(ctx)) {
        const displayLabel =
          item.label.includes(":") || item.label.startsWith(parentLabel) ? item.label : `${parentLabel}: ${item.label}`;
        const score = matchScore(query, displayLabel, [parentLabel, ...baseKeywords, ...(item.keywords ?? [])]);
        if (score > 0) {
          results.push({
            id: item.id,
            group: def.group,
            label: displayLabel,
            icon: item.icon ?? resolveIcon(def, ctx),
            disabled: item.disabled === true || def.disabled?.(ctx) === true,
            destructive: item.destructive === true,
            score,
            run: item.run,
          });
        }
      }
    } else if (def.run !== undefined) {
      const label = def.label(ctx);
      const score = matchScore(query, label, baseKeywords);
      if (score > 0) {
        const run = def.run;
        const shortcut = def.shortcutId === undefined ? undefined : formatShortcut(def.shortcutId) || undefined;
        results.push({
          id: def.id,
          group: def.group,
          label,
          icon: resolveIcon(def, ctx),
          shortcut,
          disabled: def.disabled?.(ctx) === true,
          destructive: resolveDestructive(def, ctx),
          score,
          run: () => run(ctx),
        });
      }
    }
  }
  if (query.trim() !== "") {
    results.sort((a, b) => b.score - a.score);
  }
  return results;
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
