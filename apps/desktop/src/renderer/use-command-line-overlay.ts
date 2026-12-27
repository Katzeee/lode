// Purpose: Manages Command Line open state, explicit target override, overlay FocusScope registration, and focus restoration on close.

import { useCallback, useEffect, useRef, useState } from "react";
import type { FocusScopeRegistry } from "@cairn/input";
import {
  restoreFocusAfterOverlay,
  type FocusRegionKind,
  type ResolvedScopeCommandTarget,
  type SurfaceScopeData,
} from "./command-host-types.ts";
import type { CommandTarget, CommandViewContext } from "./commands/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";

export function useCommandLineOverlay(scopeRegistry: FocusScopeRegistry<SurfaceScopeData>) {
  const [open, setOpen] = useState(false);
  const [override, setOverride] = useState<ResolvedScopeCommandTarget | undefined>();
  const preFocusRef = useRef<Readonly<{ el: HTMLElement | null; region?: FocusRegionKind }>>({ el: null });
  const commandExecutedRef = useRef(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    return scopeRegistry.register({ id: "__overlay:command-line__", layer: "overlay", order: 80 });
  }, [open, scopeRegistry]);

  const captureFocus = useCallback(() => {
    const el = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const region = scopeRegistry.findInActivePath((scope) => scope.data?.region);
    preFocusRef.current = { el, region };
    commandExecutedRef.current = false;
  }, [scopeRegistry]);

  const openWith = useCallback(
    (explicitTarget?: CommandTarget, explicitReplica?: EditorWorkspace, explicitView?: CommandViewContext) => {
      captureFocus();
      setOverride(
        explicitTarget === undefined
          ? undefined
          : { target: explicitTarget, replica: explicitReplica, view: explicitView },
      );
      setOpen(true);
    },
    [captureFocus],
  );

  const onOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (nextOpen) {
        captureFocus();
      } else {
        setOverride(undefined);
        const saved = preFocusRef.current;
        const ranCommand = commandExecutedRef.current;
        requestAnimationFrame(() => {
          if (!ranCommand || document.activeElement === document.body || document.activeElement === null) {
            restoreFocusAfterOverlay(saved.el, saved.region, scopeRegistry);
          }
        });
      }
      setOpen(nextOpen);
    },
    [captureFocus, scopeRegistry],
  );

  const toggle = useCallback(() => {
    setOverride(undefined);
    onOpenChange(!open);
  }, [onOpenChange, open]);
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  const markCommandExecuted = useCallback(() => void (commandExecutedRef.current = true), []);

  return { open, override, openWith, onOpenChange, toggle, close, markCommandExecuted };
}
