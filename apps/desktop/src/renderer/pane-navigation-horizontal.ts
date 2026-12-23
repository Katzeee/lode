// Purpose: Resolves Pane-scoped horizontal-slot, linear reading-order, Tab/Shift+Tab, and Vim tree-structural navigation queries over PaneNavigationModel.

import { parentPathPrefix } from "./outline-selection.ts";
import {
  effectivePaneSiteSlot,
  type PaneNavigationModel,
  type PaneNavSite,
  type PaneRowEntry,
  type PaneTabResolution,
} from "./pane-navigation-types.ts";
import { pathKeyOf } from "./workspace-helpers.ts";

/** Returns the owning side-slot value row pathKey for a side-slot row or its inline Supertag chip, else `undefined`. */
export function sideSlotRowKeyOf(model: PaneNavigationModel, siteKey: string | undefined): string | undefined {
  const site = siteKey === undefined ? undefined : model.sitesByKey.get(siteKey);
  if (site === undefined) {
    return undefined;
  }
  if (site.kind === "row" && site.entry.spineIndex === undefined) {
    return site.siteKey;
  }
  return site.kind === "aux" && site.slot.startsWith("tag:") && site.aux.anchorPathKey !== site.hostRowPathKey
    ? site.aux.anchorPathKey
    : undefined;
}

/** Updates the Pane's active multi-row side-slot origin whenever focus moves anywhere in the Pane. */
export function nextSideSlotRowMemory(
  model: PaneNavigationModel,
  nextSiteKey: string | undefined,
  current: string | undefined,
): string | undefined {
  if (nextSiteKey === undefined) {
    return undefined;
  }
  const direct = sideSlotRowKeyOf(model, nextSiteKey);
  if (direct !== undefined) {
    return direct;
  }
  if (current === undefined) {
    return undefined;
  }
  const nextSite = model.sitesByKey.get(nextSiteKey);
  const prevRow = model.sitesByKey.get(current);
  return nextSite !== undefined && prevRow !== undefined && nextSite.hostRowPathKey === prevRow.hostRowPathKey
    ? current
    : undefined;
}

function resolvePreferredSideRow(
  model: PaneNavigationModel,
  target: PaneNavSite | undefined,
  preferredSideRowKey: string | undefined,
): PaneNavSite | undefined {
  if (target?.kind !== "row" || target.entry.spineIndex !== undefined || preferredSideRowKey === undefined) {
    return target;
  }
  const preferred = model.sitesByKey.get(preferredSideRowKey);
  return preferred?.kind === "row" &&
    preferred.hostRowPathKey === target.hostRowPathKey &&
    preferred.slot === target.slot
    ? preferred
    : target;
}

function enterSideSlotSite(
  model: PaneNavigationModel,
  target: PaneNavSite | undefined,
  direction: "left" | "right",
  preferredSideRowKey?: string,
): PaneNavSite | undefined {
  const resolved = resolvePreferredSideRow(model, target, preferredSideRowKey);
  if (direction === "left" && resolved?.kind === "row" && resolved.entry.spineIndex === undefined) {
    const ownSlots = model.horizontalSlotsByHost.get(resolved.siteKey);
    if (ownSlots !== undefined && ownSlots.length > 1) {
      return ownSlots.at(-1);
    }
  }
  return resolved;
}

/** Resolves the adjacent horizontal slot on the SAME visual row (field label <-> value <-> value tags <-> trigger, table columns, trailing tags, or multi-button strips). */
export function resolvePaneHorizontalSlot(
  model: PaneNavigationModel,
  fromSiteKey: string,
  direction: "left" | "right",
  preferredSideRowKey?: string,
): PaneNavSite | undefined {
  const site = model.sitesByKey.get(fromSiteKey);
  if (site === undefined) {
    return undefined;
  }
  const delta = direction === "right" ? 1 : -1;
  const sideAnchorKey = sideSlotRowKeyOf(model, fromSiteKey);
  if (sideAnchorKey !== undefined) {
    const ownSlots = model.horizontalSlotsByHost.get(sideAnchorKey);
    if (ownSlots !== undefined && ownSlots.length > 1) {
      const ownIndex = ownSlots.findIndex((candidate) => candidate.siteKey === site.siteKey);
      if (ownIndex >= 0) {
        const ownNext = ownSlots[ownIndex + delta];
        if (ownNext !== undefined) {
          return ownNext;
        }
      }
    }
  }

  const slots = model.horizontalSlotsByHost.get(site.hostRowPathKey);
  if (slots === undefined || slots.length <= 1) {
    return undefined;
  }
  const hostSite = sideAnchorKey === undefined ? site : (model.sitesByKey.get(sideAnchorKey) ?? site);
  let currentSlotIndex = slots.findIndex((candidate) => candidate.siteKey === hostSite.siteKey);
  if (currentSlotIndex < 0) {
    currentSlotIndex = slots.findIndex((candidate, idx) => idx > 0 && candidate.slot === hostSite.slot);
  }
  if (currentSlotIndex < 0) {
    return undefined;
  }
  const targetIndex = currentSlotIndex + delta;
  return targetIndex >= 0 && targetIndex < slots.length
    ? enterSideSlotSite(model, slots[targetIndex], direction, preferredSideRowKey)
    : undefined;
}

/** Resolves the previous or next focusable site in deterministic Pane reading order, honoring remembered multi-row side-slot origins when stepping left out of a shared `:trigger`. */
export function resolvePaneLinearNeighbor(
  model: PaneNavigationModel,
  fromSiteKey: string,
  direction: "prev" | "next",
  preferredSideRowKey?: string,
): PaneNavSite | undefined {
  if (direction === "prev" && preferredSideRowKey !== undefined) {
    const site = model.sitesByKey.get(fromSiteKey);
    if (site?.kind === "aux" && site.slot.endsWith(":trigger")) {
      const slotLeft = resolvePaneHorizontalSlot(model, fromSiteKey, "left", preferredSideRowKey);
      if (slotLeft !== undefined) {
        return slotLeft;
      }
    }
  }
  const index = model.linearOrder.findIndex((site) => site.siteKey === fromSiteKey);
  return index < 0 ? undefined : model.linearOrder[index + (direction === "next" ? 1 : -1)];
}

/**
 * Unified Tab / Shift+Tab resolver for horizontal fields, tables, trailing tags, and aux strips.
 * Returns `undefined` on ordinary outline rows so standard indent/outdent runs unchanged.
 */
export function resolvePaneTabTarget(
  model: PaneNavigationModel,
  fromSiteKey: string,
  direction: "next" | "prev",
  preferredSideRowKey?: string,
): PaneTabResolution | undefined {
  const site = model.sitesByKey.get(fromSiteKey);
  if (site === undefined) {
    return undefined;
  }
  if (site.kind === "aux" && site.aux.placement !== "side-slot") {
    const neighbor = resolvePaneHorizontalSlot(
      model,
      fromSiteKey,
      direction === "next" ? "right" : "left",
      preferredSideRowKey,
    );
    return neighbor === undefined ? { kind: "consume" } : { kind: "site", site: neighbor };
  }
  const hostEntry = model.byPathKey.get(site.hostRowPathKey);
  if (hostEntry === undefined) {
    return undefined;
  }
  const effectiveSlot = effectivePaneSiteSlot(model, site);

  if (hostEntry.inTable) {
    const tableSlice = model.slicesById.get(hostEntry.viewId);
    if (tableSlice === undefined) {
      return { kind: "consume" };
    }
    const tableSites: PaneNavSite[] = [];
    for (const row of tableSlice.visible) {
      const slots = model.horizontalSlotsByHost.get(row.pathKey);
      if (slots !== undefined) {
        tableSites.push(...slots.filter((s) => !s.slot.startsWith("tag:")));
      }
    }
    const currentIndex = tableSites.findIndex(
      (candidate) => candidate.hostRowPathKey === site.hostRowPathKey && candidate.slot === effectiveSlot,
    );
    const target = currentIndex < 0 ? undefined : tableSites[currentIndex + (direction === "next" ? 1 : -1)];
    const resolved = resolvePreferredSideRow(model, target, direction === "prev" ? preferredSideRowKey : undefined);
    return resolved === undefined ? { kind: "consume" } : { kind: "site", site: resolved };
  }

  if (hostEntry.row.isHorizontalTuple) {
    const isLabel = site.kind === "row" && site.siteKey === hostEntry.pathKey;
    if (isLabel && direction === "prev") {
      return undefined;
    }
    const tupleSlots = (model.horizontalSlotsByHost.get(hostEntry.pathKey) ?? []).filter(
      (s) => !s.slot.startsWith("tag:"),
    );
    let idx = tupleSlots.findIndex((candidate) => candidate.siteKey === site.siteKey);
    if (idx < 0) {
      idx = tupleSlots.findIndex((candidate, i) => i > 0 && candidate.slot === effectiveSlot);
    }
    const target = idx < 0 ? undefined : tupleSlots[idx + (direction === "next" ? 1 : -1)];
    const resolved = resolvePreferredSideRow(model, target, direction === "prev" ? preferredSideRowKey : undefined);
    if (resolved === undefined) {
      return { kind: "consume" };
    }
    return isLabel && direction === "next" && resolved.kind === "aux" && resolved.aux.kind === "placeholder"
      ? { kind: "create-field-value", hostRow: hostEntry.row }
      : { kind: "site", site: resolved };
  }

  if (site.slot.startsWith("tag:")) {
    const neighbor = resolvePaneHorizontalSlot(
      model,
      fromSiteKey,
      direction === "next" ? "right" : "left",
      preferredSideRowKey,
    );
    return neighbor === undefined ? { kind: "consume" } : { kind: "site", site: neighbor };
  }

  return undefined;
}

/** Resolves Vim outliner structural motions (`{` prev-sibling, `}` next-sibling, `gp` parent). */
export function resolvePaneTreeTarget(
  model: PaneNavigationModel,
  fromSiteKey: string,
  motion: "prev-sibling" | "next-sibling" | "parent",
  count = 1,
): PaneRowEntry | undefined {
  const site = model.sitesByKey.get(fromSiteKey);
  if (site === undefined) {
    return undefined;
  }
  const steps = Math.max(1, count);

  if (motion === "parent") {
    let currentKey: string = site.siteKey;
    let remaining = steps;
    if (site.kind === "aux") {
      const parentKey =
        site.aux.placement === "side-slot" && !site.slot.startsWith("tag:")
          ? site.hostRowPathKey
          : site.aux.anchorPathKey;
      const host = model.byPathKey.get(parentKey);
      if (host === undefined) {
        return undefined;
      }
      currentKey = host.pathKey;
      remaining--;
    } else if (site.entry.spineIndex === undefined) {
      const host = model.byPathKey.get(site.hostRowPathKey);
      if (host === undefined) {
        return undefined;
      }
      currentKey = host.pathKey;
      remaining--;
    }
    let currentEntry = model.byPathKey.get(currentKey);
    while (remaining > 0 && currentEntry !== undefined) {
      const structuralParent =
        currentEntry.row.path.length > 2
          ? model.byPathKey.get(pathKeyOf(currentEntry.row.path.slice(0, -1)))
          : undefined;
      const parentEntry =
        structuralParent ??
        (currentEntry.hostRowPathKey === undefined ? undefined : model.byPathKey.get(currentEntry.hostRowPathKey));
      if (parentEntry === undefined || parentEntry.pathKey === currentEntry.pathKey) {
        break;
      }
      currentEntry = parentEntry;
      remaining--;
    }
    return currentEntry !== undefined && currentEntry.pathKey !== fromSiteKey ? currentEntry : undefined;
  }

  const anchorEntry =
    site.kind === "row" && site.entry.spineIndex !== undefined ? site.entry : model.byPathKey.get(site.hostRowPathKey);
  const ownerSlice = anchorEntry === undefined ? undefined : model.slicesById.get(anchorEntry.viewId);
  if (anchorEntry === undefined || ownerSlice === undefined) {
    return undefined;
  }
  const parentPrefix = parentPathPrefix(anchorEntry.pathKey);
  const siblings = ownerSlice.visible.filter((row) => parentPathPrefix(row.pathKey) === parentPrefix);
  const index = siblings.findIndex((row) => row.pathKey === anchorEntry.pathKey);
  if (index < 0) {
    return undefined;
  }
  const targetIndex = Math.max(0, Math.min(siblings.length - 1, index + (motion === "next-sibling" ? steps : -steps)));
  const targetRow = siblings[targetIndex];
  return targetRow === undefined || targetRow.pathKey === anchorEntry.pathKey
    ? undefined
    : model.byPathKey.get(targetRow.pathKey);
}
