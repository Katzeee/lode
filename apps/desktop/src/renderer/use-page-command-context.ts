// Purpose: Registers page fallback command context and focus-activated header command surfaces with CommandHostProvider.

import { useCallback, useEffect, useId, useRef } from "react";
import type { NodeAddress } from "@lode/core";
import { useCommandHost } from "./command-host-context.tsx";
import type { CommandViewContext, PageHeaderTarget } from "./commands/types.ts";

export function usePageCommandContext(
  active: boolean,
  pageHeader: PageHeaderTarget | undefined,
  view: CommandViewContext | undefined,
  onCreatedSupertag?: (node: NodeAddress, caret: number) => void,
): void {
  const { registerPageContext, clearPageContext } = useCommandHost();
  const tokenRef = useRef<symbol>(Symbol("page-command-context"));
  const latestRef = useRef({ active, pageHeader, view, onCreatedSupertag });
  latestRef.current = { active, pageHeader, view, onCreatedSupertag };

  useEffect(() => {
    const token = tokenRef.current;
    const latest = latestRef.current;
    if (latest.active) {
      registerPageContext(token, latest.pageHeader, latest.view, latest.onCreatedSupertag);
    } else {
      clearPageContext(token);
    }
  });

  useEffect(() => {
    const token = tokenRef.current;
    return () => clearPageContext(token);
  }, [clearPageContext]);
}

/**
 * Registers a focusable node header (page title or Supertag tab header) as an ActiveCommandSurface
 * so keyboard command entry (Cmd/Ctrl+K) targets the exact same header target and view context as
 * the header's context menu, and clears any stale selection on the previous outline surface.
 */
export function useHeaderCommandSurface(target: PageHeaderTarget, view?: CommandViewContext): () => void {
  const { setActiveSurface, clearActiveSurface } = useCommandHost();
  const surfaceId = useId();
  const latestRef = useRef({ target, view });
  latestRef.current = { target, view };

  useEffect(() => () => clearActiveSurface(surfaceId), [clearActiveSurface, surfaceId]);

  return useCallback(() => {
    setActiveSurface({
      id: surfaceId,
      getTarget: () => latestRef.current.target,
      getView: () => latestRef.current.view,
    });
  }, [setActiveSurface, surfaceId]);
}
