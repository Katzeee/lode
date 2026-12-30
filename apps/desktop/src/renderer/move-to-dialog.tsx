// Purpose: Renders the single-workspace Move to / Move and leave reference destination palette over CommandPalette.

import { useEffect, useMemo, useRef, useState } from "react";
import { addressKey, sameAddress, type NodeAddress, type OccurrenceAddress } from "@lode/core/client";
import { CommandPalette, Icon, toast, type IconGlyph, type SuggestionItem } from "@cairn/ui";
import { Bookmark, Calendar, FolderInput, Home, Library, Share2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import { restoreFocusAfterOverlay, type FocusRegionKind } from "./command-host-types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { nodeDisplayLabel } from "./journal-format.ts";
import { useEditorQuery } from "./use-editor-query.ts";
import { useMoveTargetSearch } from "./use-move-target-search.ts";

export type ScopedMoveTo = Readonly<{
  replica: EditorWorkspace;
  lines: readonly OccurrenceAddress[];
  leaveReference: boolean;
}>;

type MovePaletteItem = SuggestionItem &
  Readonly<{
    destination: NodeAddress | Readonly<{ kind: "today" }>;
    displayName: string;
  }>;

type MoveToDialogProps = Readonly<{
  target: ScopedMoveTo | undefined;
  onClose: () => void;
}>;

const MOVE_TARGETS_QUERY = { kind: "moveTargets" } as const;

export function MoveToDialog({ target, onClose }: MoveToDialogProps) {
  const { locale, t } = useI18n();
  const { scopeRegistry, vimHost } = useCommandHost();
  const [query, setQuery] = useState("");
  const open = target !== undefined;
  const replica = target?.replica;
  const preOpenFocusRef = useRef<Readonly<{ el: HTMLElement | null; region?: FocusRegionKind }>>({ el: null });
  const actedRef = useRef(false);
  const wasOpenRef = useRef(false);

  const savedTargetItems = useEditorQuery(replica, open ? MOVE_TARGETS_QUERY : undefined);

  useEffect(() => {
    if (open) {
      vimHost.onOverlayOpen();
      if (!wasOpenRef.current) {
        preOpenFocusRef.current = {
          el: document.activeElement instanceof HTMLElement ? document.activeElement : null,
          region: scopeRegistry.findInActivePath((scope) => scope.data?.region),
        };
        actedRef.current = false;
      }
      setQuery("");
    } else if (wasOpenRef.current && !actedRef.current) {
      const saved = preOpenFocusRef.current;
      requestAnimationFrame(() => restoreFocusAfterOverlay(saved.el, saved.region, scopeRegistry));
    }
    wasOpenRef.current = open;
  }, [open, scopeRegistry, vimHost]);

  const trimmed = query.trim();
  const searchEntries = useMoveTargetSearch(replica, open, query);

  const movedNodeKeys = useMemo(
    () => new Set((target?.lines ?? []).map((line) => addressKey(line.node))),
    [target?.lines],
  );
  const singleSourceParent =
    target !== undefined && target.lines.length > 0 && !target.leaveReference
      ? target.lines.every((line) => sameAddress(line.parent, target.lines[0]!.parent))
        ? target.lines[0]!.parent
        : undefined
      : undefined;

  const items = useMemo<readonly MovePaletteItem[]>(() => {
    if (replica === undefined || target === undefined) {
      return [];
    }
    const needle = trimmed.toLowerCase();
    const matches = (label: string) => needle === "" || label.toLowerCase().includes(needle);
    const seen = new Set<string>();
    const out: MovePaletteItem[] = [];

    const pushNode = (
      id: string,
      label: string,
      destination: NodeAddress | Readonly<{ kind: "today" }>,
      group: string,
      glyph: IconGlyph,
      description?: string,
    ) => {
      if (typeof destination === "string") {
        if (movedNodeKeys.has(destination) || seen.has(destination)) {
          return;
        }
        if (singleSourceParent !== undefined && sameAddress(singleSourceParent, destination)) {
          return;
        }
        seen.add(destination);
      }
      out.push({
        id,
        label,
        displayName: label,
        destination,
        group,
        leading: <Icon glyph={glyph} size="sm" />,
        ...(description !== undefined ? { description } : {}),
      });
    };

    const builtInGroup = t("move.groupBuiltIn");
    if (matches(t("move.destToday"))) {
      pushNode("builtin:today", t("move.destToday"), { kind: "today" }, builtInGroup, Calendar);
    }
    if (matches(t("move.destHome"))) {
      pushNode("builtin:home", t("move.destHome"), replica.system.home, builtInGroup, Home);
    }
    if (matches(t("move.destLibrary"))) {
      pushNode("builtin:library", t("move.destLibrary"), replica.system.library, builtInGroup, Library);
    }

    const savedGroup = t("move.groupSavedTargets");
    for (const entry of savedTargetItems ?? []) {
      if (typeof entry.node !== "string") {
        continue;
      }
      const label = nodeDisplayLabel(
        replica.system,
        entry.node,
        entry.header.name,
        entry.journalDate,
        locale,
        t,
        "compact",
      );
      const pathText = entry.ancestorLabels?.map((item) => item.text).join(" / ");
      if (matches(label) || (pathText !== undefined && matches(pathText))) {
        pushNode(`saved:${entry.node}`, label, entry.node, savedGroup, Bookmark, pathText);
      }
    }

    const searchGroup = t("move.groupSearch");
    for (const entry of searchEntries) {
      const label = entry.name.trim() === "" ? t("nav.untitled") : entry.name.trim();
      pushNode(`search:${entry.node}`, label, entry.node, searchGroup, FolderInput);
    }
    return out;
  }, [locale, movedNodeKeys, replica, savedTargetItems, searchEntries, singleSourceParent, t, target, trimmed]);

  const handleSelect = (item: MovePaletteItem) => {
    if (target === undefined) {
      return;
    }
    actedRef.current = true;
    const { replica: ws, lines, leaveReference } = target;
    onClose();
    void ws
      .dispatch({
        kind: "moveOccurrences",
        lines,
        destination: item.destination,
        leaveReference,
      })
      .then((count) => {
        if (count !== undefined && count > 0) {
          toast({
            title:
              count === 1 ? t("move.movedToast", item.displayName) : t("move.movedManyToast", count, item.displayName),
          });
        }
      });
  };

  return (
    <CommandPalette
      emptyLabel={t("move.emptyResults")}
      items={items}
      label={target?.leaveReference ? t("move.dialogLeaveRefTitle") : t("move.dialogTitle")}
      leading={<Icon glyph={target?.leaveReference ? Share2 : FolderInput} size="sm" />}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onClose();
        }
      }}
      onQueryChange={setQuery}
      onSelect={handleSelect}
      open={open}
      placeholder={t("move.dialogPlaceholder")}
      query={query}
      size="md"
    />
  );
}
