// Purpose: Builds the Pane's unified navigation graph (vertical spine rows & aux strips, horizontal slots & tags, and linear reading order) and re-exports all navigation resolvers and types.

import {
  isSideSlot,
  type PaneAuxSite,
  type PaneAuxSlot,
  type PaneNavigationModel,
  type PaneNavSite,
  type PaneRowEntry,
  type PaneSideSlot,
  type PaneViewSlice,
} from "./pane-navigation-types.ts";

export * from "./pane-navigation-types.ts";

export {
  nextSideSlotRowMemory,
  resolvePaneHorizontalSlot,
  resolvePaneLinearNeighbor,
  resolvePaneTabTarget,
  resolvePaneTreeTarget,
  sideSlotRowKeyOf,
} from "./pane-navigation-horizontal.ts";
export { resolvePaneVerticalTarget } from "./pane-navigation-queries.ts";

function pushGrouped<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) {
    map.set(key, [value]);
  } else {
    list.push(value);
  }
}

function collectOrderedSideSlots(
  hostSlice: PaneViewSlice,
  sideSlices: readonly PaneViewSlice[],
  hostSideAux: readonly PaneAuxSite[],
): readonly PaneAuxSlot[] {
  const ordered: PaneAuxSlot[] = [];
  const seen = new Set<PaneAuxSlot>();
  const add = (slot: PaneAuxSlot) => {
    if (!seen.has(slot)) {
      seen.add(slot);
      ordered.push(slot);
    }
  };
  const addWithTrigger = (base: PaneSideSlot) => {
    add(base);
    if (hostSideAux.some((aux) => aux.slot === `${base}:trigger`)) {
      add(`${base}:trigger`);
    }
  };
  for (const aux of hostSideAux) {
    if (aux.slot?.startsWith("tag:")) {
      add(aux.slot);
    }
  }
  if (hostSlice.inTable && hostSlice.tableColumns !== undefined) {
    for (const fieldId of hostSlice.tableColumns) {
      addWithTrigger(`cell:${fieldId}`);
    }
  }
  for (const s of sideSlices) {
    if (isSideSlot(s.slot)) {
      addWithTrigger(s.slot);
    }
  }
  for (const aux of hostSideAux) {
    if (aux.slot !== undefined && !aux.slot.startsWith("tag:")) {
      add(aux.slot);
    }
  }
  return ordered;
}

/** Recursively flattens all registered views and aux sites in one Pane into a unified 2D spine/slot/linear topology. */
export function buildPaneNavigationModel(
  slices: readonly PaneViewSlice[],
  auxSites: readonly PaneAuxSite[] = [],
): PaneNavigationModel {
  const sorted = [...slices].sort((a, b) => a.order - b.order);
  const sortedAux = [...auxSites].sort((a, b) => a.order - b.order);
  const slicesById = new Map(sorted.map((slice) => [slice.viewId, slice]));
  const auxByKey = new Map(sortedAux.map((aux) => [aux.siteKey, aux]));
  const sideAuxByHost = new Map<string, PaneAuxSite[]>();
  const beforeByAnchor = new Map<string, PaneAuxSite[]>();
  const afterByAnchor = new Map<string, PaneAuxSite[]>();
  for (const aux of sortedAux) {
    const targetMap =
      aux.placement === "side-slot"
        ? sideAuxByHost
        : aux.placement === "before-children"
          ? beforeByAnchor
          : afterByAnchor;
    pushGrouped(targetMap, aux.anchorPathKey, aux);
  }

  const byHost = new Map<string, PaneViewSlice[]>();
  const roots: PaneViewSlice[] = [];
  const lastRootByAnchor = new Map<string, PaneViewSlice>();
  for (const slice of sorted) {
    if (slice.hostRowPathKey === undefined) {
      roots.push(slice);
      if (slice.rootPathKey !== undefined) {
        lastRootByAnchor.set(slice.rootPathKey, slice);
      }
    } else {
      pushGrouped(byHost, slice.hostRowPathKey, slice);
    }
  }

  const all: PaneRowEntry[] = [];
  const spine: PaneRowEntry[] = [];
  const spineSites: PaneNavSite[] = [];
  const byPathKey = new Map<string, PaneRowEntry>();
  const sitesByKey = new Map<string, PaneNavSite>();
  const linearOrder: PaneNavSite[] = [];
  const horizontalSlotsByHost = new Map<string, readonly PaneNavSite[]>();
  const visitedSlices = new Set<string>();
  const emittedBefore = new Set<string>();
  const emittedAfter = new Set<string>();

  const registerSite = (site: PaneNavSite): void => {
    if (!sitesByKey.has(site.siteKey)) {
      sitesByKey.set(site.siteKey, site);
      linearOrder.push(site);
    }
  };

  const emitStrips = (
    anchorPathKey: string | undefined,
    placement: "before-children" | "after-children",
    inTable: boolean,
  ): void => {
    if (anchorPathKey === undefined) {
      return;
    }
    const guard = placement === "before-children" ? emittedBefore : emittedAfter;
    if (guard.has(anchorPathKey)) {
      return;
    }
    guard.add(anchorPathKey);
    const items = (placement === "before-children" ? beforeByAnchor : afterByAnchor).get(anchorPathKey);
    if (items === undefined || items.length === 0) {
      return;
    }
    const groups = new Map<string, PaneAuxSite[]>();
    for (const item of items) {
      pushGrouped(groups, item.stripGroup ?? item.siteKey, item);
    }
    for (const groupItems of groups.values()) {
      const leader = groupItems[0]!;
      const stripSites: PaneNavSite[] = [];
      for (let i = 0; i < groupItems.length; i++) {
        const aux = groupItems[i]!;
        const site: PaneNavSite = {
          kind: "aux",
          siteKey: aux.siteKey,
          aux,
          hostRowPathKey: leader.siteKey,
          slot: "root",
          inTable,
          spineSiteIndex: i === 0 ? spineSites.length : undefined,
        };
        if (i === 0) {
          spineSites.push(site);
        }
        registerSite(site);
        stripSites.push(site);
      }
      horizontalSlotsByHost.set(leader.siteKey, stripSites);
    }
  };

  const visitSlice = (slice: PaneViewSlice, insideSideSlot: boolean, emitRootAfter: boolean): void => {
    if (visitedSlices.has(slice.viewId)) {
      return;
    }
    visitedSlices.add(slice.viewId);
    const side = insideSideSlot || isSideSlot(slice.slot);
    const sliceAnchor = slice.rootPathKey ?? slice.hostRowPathKey;
    if (!side && slice.hostRowPathKey === undefined) {
      emitStrips(sliceAnchor, "before-children", slice.inTable);
    }

    const openAncestors: string[] = [];
    for (const row of slice.visible) {
      if (!side) {
        while (openAncestors.length > 0 && !row.pathKey.startsWith(`${openAncestors.at(-1)!}/`)) {
          emitStrips(openAncestors.pop(), "after-children", slice.inTable);
        }
      }
      const entry: PaneRowEntry = {
        row,
        pathKey: row.pathKey,
        viewId: slice.viewId,
        slot: slice.slot,
        hostRowPathKey: slice.hostRowPathKey,
        inTable: slice.inTable,
        spineIndex: side ? undefined : spine.length,
      };
      all.push(entry);
      if (!side) {
        spine.push(entry);
      }
      if (!byPathKey.has(row.pathKey)) {
        byPathKey.set(row.pathKey, entry);
      }
      const rowSite: PaneNavSite = {
        kind: "row",
        siteKey: entry.pathKey,
        entry,
        hostRowPathKey: side ? (entry.hostRowPathKey ?? entry.pathKey) : entry.pathKey,
        slot: entry.slot,
        inTable: entry.inTable,
        spineSiteIndex: side ? undefined : spineSites.length,
      };
      if (!side) {
        spineSites.push(rowSite);
      }
      registerSite(rowSite);

      const hosted = byHost.get(row.pathKey) ?? [];
      const hostSideAux = sideAuxByHost.get(row.pathKey) ?? [];
      const sideSlices = hosted.filter((child) => isSideSlot(child.slot));
      const childViewSlices = hosted.filter((child) => !isSideSlot(child.slot));

      if (!side) {
        const horizontalSlots: PaneNavSite[] = [rowSite];
        for (const sideSlot of collectOrderedSideSlots(slice, sideSlices, hostSideAux)) {
          const matchingSlices = sideSlices.filter((s) => s.slot === sideSlot);
          let firstSiteForSlot: PaneNavSite | undefined;
          for (const childSlice of matchingSlices) {
            const beforeLen = linearOrder.length;
            visitSlice(childSlice, true, false);
            if (firstSiteForSlot === undefined && linearOrder.length > beforeLen) {
              firstSiteForSlot = linearOrder[beforeLen];
            }
          }
          if (firstSiteForSlot === undefined) {
            const aux = hostSideAux.find((c) => c.slot === sideSlot);
            if (aux !== undefined) {
              const auxSite: PaneNavSite = {
                kind: "aux",
                siteKey: aux.siteKey,
                aux,
                hostRowPathKey: row.pathKey,
                slot: sideSlot,
                inTable: slice.inTable,
              };
              registerSite(auxSite);
              firstSiteForSlot = auxSite;
            }
          }
          if (firstSiteForSlot !== undefined) {
            horizontalSlots.push(firstSiteForSlot);
          }
        }
        horizontalSlotsByHost.set(row.pathKey, horizontalSlots);
        emitStrips(row.pathKey, "before-children", slice.inTable);
      } else {
        const valueTags: PaneNavSite[] = [];
        for (const aux of hostSideAux) {
          if (!aux.slot?.startsWith("tag:")) {
            continue;
          }
          const auxSite: PaneNavSite = {
            kind: "aux",
            siteKey: aux.siteKey,
            aux,
            hostRowPathKey: rowSite.hostRowPathKey,
            slot: aux.slot,
            inTable: slice.inTable,
          };
          registerSite(auxSite);
          valueTags.push(auxSite);
        }
        if (valueTags.length > 0) {
          horizontalSlotsByHost.set(row.pathKey, [rowSite, ...valueTags]);
        }
        for (const childSlice of sideSlices) {
          visitSlice(childSlice, true, false);
        }
      }

      for (const childSlice of childViewSlices) {
        visitSlice(childSlice, side, false);
      }
      if (!side) {
        openAncestors.push(row.pathKey);
      }
    }

    if (!side) {
      while (openAncestors.length > 0) {
        emitStrips(openAncestors.pop(), "after-children", slice.inTable);
      }
      if (emitRootAfter) {
        emitStrips(sliceAnchor, "after-children", slice.inTable);
      }
    }
  };

  for (const root of roots) {
    const isLast = root.rootPathKey === undefined || lastRootByAnchor.get(root.rootPathKey) === root;
    visitSlice(root, false, isLast);
  }
  return { all, spine, spineSites, byPathKey, slicesById, auxByKey, sitesByKey, linearOrder, horizontalSlotsByHost };
}
