// Purpose: Manages ephemeral pane-local UI state (expanded paths, hidden-field visibility controller, and open LiveSearch query editors).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { NodeAddress, Workspace } from "@lode/core";
import type { HiddenFieldCommands } from "./commands/types.ts";
import { HiddenFieldsController, type HideFieldAction } from "./hidden-fields-state.ts";

export function usePaneEphemeralState(
  replica: Workspace,
  paneRoot: NodeAddress,
  initialExpanded?: () => ReadonlyMap<string, boolean>,
  onLayoutChange?: () => void,
) {
  const onLayoutChangeRef = useRef(onLayoutChange);
  onLayoutChangeRef.current = onLayoutChange;
  const [expandedByPath, setExpandedByPath] = useState<ReadonlyMap<string, boolean>>(
    () => initialExpanded?.() ?? new Map<string, boolean>(),
  );
  const hiddenFields = useMemo(() => new HiddenFieldsController(), [replica, paneRoot]);
  const [hiddenFieldsVersion, setHiddenFieldsVersion] = useState(0);
  const [openQueryEditors, setOpenQueryEditors] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    setHiddenFieldsVersion(0);
    setOpenQueryEditors(new Set());
  }, [replica, paneRoot]);

  const setExpanded = useCallback((pathKey: string, open: boolean) => {
    onLayoutChangeRef.current?.();
    setExpandedByPath((current) => (current.get(pathKey) === open ? current : new Map(current).set(pathKey, open)));
  }, []);

  const showHiddenField = useCallback(
    (parentPathKey: string, fieldKey: string) => {
      if (hiddenFields.showField(parentPathKey, fieldKey)) {
        onLayoutChangeRef.current?.();
        setHiddenFieldsVersion((v) => v + 1);
      }
    },
    [hiddenFields],
  );

  const hideField = useCallback(
    (parentPathKey: string, fieldKey: string) => {
      if (hiddenFields.hideField(parentPathKey, fieldKey)) {
        onLayoutChangeRef.current?.();
        setHiddenFieldsVersion((v) => v + 1);
      }
    },
    [hiddenFields],
  );

  const setHideFieldState = useCallback(
    (parent: NodeAddress, parentPathKey: string, action: HideFieldAction) => {
      if (hiddenFields.setHideFieldState(replica, parent, parentPathKey, action)) {
        onLayoutChangeRef.current?.();
        setHiddenFieldsVersion((v) => v + 1);
      }
    },
    [hiddenFields, replica],
  );

  const setHiddenSectionExpanded = useCallback(
    (parentPathKey: string, open: boolean) => {
      if (hiddenFields.setSectionExpanded(parentPathKey, open)) {
        setHiddenFieldsVersion((v) => v + 1);
      }
    },
    [hiddenFields],
  );

  const toggleHiddenSectionExpanded = useCallback(
    (parentPathKey: string) => {
      if (hiddenFields.toggleSectionExpanded(parentPathKey)) {
        setHiddenFieldsVersion((v) => v + 1);
      }
    },
    [hiddenFields],
  );

  const hiddenFieldCommands: HiddenFieldCommands = useMemo(
    () => ({
      hideField,
      setHideFieldState,
      findNearestHiddenSection: (path) => hiddenFields.findNearestHiddenSection(path),
      isHiddenSectionExpanded: (parentPathKey) => hiddenFields.isSectionExpanded(parentPathKey),
      toggleHiddenSectionExpanded,
    }),
    [hiddenFields, hideField, setHideFieldState, toggleHiddenSectionExpanded],
  );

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
      hiddenFields,
      hiddenFieldsVersion,
      hiddenFieldCommands,
      openQueryEditors,
      setExpanded,
      showHiddenField,
      hideField,
      setHideFieldState,
      setHiddenSectionExpanded,
      toggleHiddenSectionExpanded,
      setQueryEditorOpen,
      toggleQueryEditor,
    }),
    [
      expandedByPath,
      hiddenFields,
      hiddenFieldsVersion,
      hiddenFieldCommands,
      openQueryEditors,
      setExpanded,
      showHiddenField,
      hideField,
      setHideFieldState,
      setHiddenSectionExpanded,
      toggleHiddenSectionExpanded,
      setQueryEditorOpen,
      toggleQueryEditor,
    ],
  );
}

export type PaneEphemeralState = ReturnType<typeof usePaneEphemeralState>;
