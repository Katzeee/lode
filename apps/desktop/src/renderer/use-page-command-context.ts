// Purpose: Registers page fallback command context and focus-activated header FocusScopes with CommandHostProvider.

import { useCallback, useEffect, useId, useRef } from "react";
import type { NodeAddress } from "@lode/core";
import { useCommandHost } from "./command-host-context.tsx";
import type { CommandViewContext, PageHeaderTarget } from "./commands/types.ts";
import { useParentScope } from "./focus-scope.tsx";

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
 * Registers a focusable node header (page title or Supertag tab header) as a FocusScope
 * so keyboard command entry (Cmd/Ctrl+K) targets the exact same header target and view context as
 * the header's context menu, and deactivates any stale selection on sibling outline scopes.
 */
export function useHeaderCommandSurface(target: PageHeaderTarget, view?: CommandViewContext): () => void {
  const { scopeRegistry } = useCommandHost();
  const parentScope = useParentScope();
  const surfaceId = useId();
  const latestRef = useRef({ target, view });
  latestRef.current = { target, view };

  useEffect(
    () =>
      scopeRegistry.register({
        id: surfaceId,
        parentId: parentScope?.scopeId,
        data: {
          getTarget: () => latestRef.current.target,
          getView: () => latestRef.current.view,
        },
      }),
    [parentScope?.scopeId, scopeRegistry, surfaceId],
  );

  return useCallback(() => {
    scopeRegistry.activate(surfaceId);
  }, [scopeRegistry, surfaceId]);
}
