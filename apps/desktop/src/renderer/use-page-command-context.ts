// Purpose: Registers the active page's header and view context with CommandHostProvider and cleans up on unmount or deactivation.

import { useEffect, useRef } from "react";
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
