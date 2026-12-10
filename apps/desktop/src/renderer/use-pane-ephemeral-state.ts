// Purpose: Manages ephemeral pane-local UI sets (expanded paths, temporarily revealed hidden fields, and open LiveSearch query editors).

import { useCallback, useEffect, useMemo, useState } from "react";
import type { NodeAddress, Workspace } from "@lode/core";

export function usePaneEphemeralState(
  replica: Workspace,
  paneRoot: NodeAddress,
  initialExpanded?: () => ReadonlyMap<string, boolean>,
) {
  const [expandedByPath, setExpandedByPath] = useState<ReadonlyMap<string, boolean>>(
    () => initialExpanded?.() ?? new Map<string, boolean>(),
  );
  const [revealedHiddenFields, setRevealedHiddenFields] = useState<ReadonlySet<string>>(() => new Set());
  const [expandedHiddenSections, setExpandedHiddenSections] = useState<ReadonlySet<string>>(() => new Set());
  const [openQueryEditors, setOpenQueryEditors] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    setRevealedHiddenFields(new Set());
    setExpandedHiddenSections(new Set());
    setOpenQueryEditors(new Set());
  }, [replica, paneRoot]);

  const setExpanded = useCallback((pathKey: string, open: boolean) => {
    setExpandedByPath((current) => (current.get(pathKey) === open ? current : new Map(current).set(pathKey, open)));
  }, []);

  const revealHiddenField = useCallback((rowPathKey: string) => {
    setRevealedHiddenFields((current) => (current.has(rowPathKey) ? current : new Set(current).add(rowPathKey)));
  }, []);

  const setHiddenSectionExpanded = useCallback((parentPathKey: string, open: boolean) => {
    setExpandedHiddenSections((current) => {
      if (current.has(parentPathKey) === open) {
        return current;
      }
      const next = new Set(current);
      if (open) {
        next.add(parentPathKey);
      } else {
        next.delete(parentPathKey);
      }
      return next;
    });
  }, []);

  const setQueryEditorOpen = useCallback((pathKey: string, open: boolean) => {
    setOpenQueryEditors((current) => {
      if (current.has(pathKey) === open) {
        return current;
      }
      const next = new Set(current);
      if (open) {
        next.add(pathKey);
      } else {
        next.delete(pathKey);
      }
      return next;
    });
  }, []);

  const toggleQueryEditor = useCallback((pathKey: string) => {
    setOpenQueryEditors((current) => {
      const next = new Set(current);
      if (next.has(pathKey)) {
        next.delete(pathKey);
      } else {
        next.add(pathKey);
      }
      return next;
    });
  }, []);

  return useMemo(
    () => ({
      expandedByPath,
      revealedHiddenFields,
      expandedHiddenSections,
      openQueryEditors,
      setExpanded,
      revealHiddenField,
      setHiddenSectionExpanded,
      setQueryEditorOpen,
      toggleQueryEditor,
    }),
    [
      expandedByPath,
      revealedHiddenFields,
      expandedHiddenSections,
      openQueryEditors,
      setExpanded,
      revealHiddenField,
      setHiddenSectionExpanded,
      setQueryEditorOpen,
      toggleQueryEditor,
    ],
  );
}
