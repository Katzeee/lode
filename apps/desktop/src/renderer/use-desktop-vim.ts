// Purpose: Connects DesktopVimHost to React UI preferences, window blur, modal overlay open, and region transitions.

import { useEffect, useMemo, useRef } from "react";
import type { FocusScopeRegistry } from "@cairn/input";
import { focusScopeRegionByDirection, type FocusRegionKind, type SurfaceScopeData } from "./command-host-types.ts";
import { readUiPreferences, useUiPreferences } from "./ui-preferences.ts";
import { DesktopVimHost } from "./vim-host.ts";

export function useDesktopVimHost(
  scopeRegistry: FocusScopeRegistry<SurfaceScopeData>,
  anyModalOpen: boolean,
): DesktopVimHost {
  const { vimMode } = useUiPreferences();
  const lastRegionRef = useRef<FocusRegionKind | undefined>(undefined);
  const vimHost = useMemo(
    () =>
      new DesktopVimHost({
        enabled: readUiPreferences().vimMode,
        onFocusRegion: (direction) => focusScopeRegionByDirection(scopeRegistry, direction),
      }),
    [scopeRegistry],
  );

  useEffect(() => {
    vimHost.setEnabled(vimMode);
  }, [vimHost, vimMode]);

  useEffect(() => {
    const onWindowBlur = () => vimHost.onBlur();
    window.addEventListener("blur", onWindowBlur);
    return () => window.removeEventListener("blur", onWindowBlur);
  }, [vimHost]);

  useEffect(
    () =>
      scopeRegistry.subscribe(() => {
        const nextRegion = scopeRegistry.findInActivePath((scope) => scope.data?.region);
        if (nextRegion !== undefined && lastRegionRef.current !== undefined && nextRegion !== lastRegionRef.current) {
          vimHost.onRegionChange();
        }
        if (nextRegion !== undefined) {
          lastRegionRef.current = nextRegion;
        }
      }),
    [scopeRegistry, vimHost],
  );

  useEffect(() => {
    if (anyModalOpen) {
      vimHost.onOverlayOpen();
    }
  }, [anyModalOpen, vimHost]);

  return vimHost;
}
