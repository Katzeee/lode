// Purpose: Renders a compact Patina-styled Vim mode and pending-sequence indicator badge when Vim mode is enabled.

import { useSyncExternalStore } from "react";
import type { VimMode, VimState } from "@cairn/input/vim";
import { Badge } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import type { MessageKey } from "../i18n/types.ts";
import { useCommandHost } from "./command-host-context.tsx";

function formatPendingSequence(state: VimState): string {
  const parts: string[] = [];
  if (state.pendingRegister !== undefined) {
    parts.push(`"${state.pendingRegister}`);
  }
  if (state.operatorCount !== undefined) {
    parts.push(String(state.operatorCount));
  }
  if (state.operator !== undefined) {
    const opKey =
      state.operator === "delete"
        ? "d"
        : state.operator === "change"
          ? "c"
          : state.operator === "yank"
            ? "y"
            : state.operator === "indent"
              ? ">"
              : "<";
    parts.push(opKey);
  }
  if (state.count !== undefined) {
    parts.push(String(state.count));
  }
  if (state.pendingPrefix !== undefined) {
    parts.push(state.pendingPrefix === "quote" ? '"' : state.pendingPrefix === "ctrl-w" ? "C-w" : state.pendingPrefix);
  }
  return parts.join("");
}

function modeLabelKey(mode: VimMode): MessageKey {
  switch (mode) {
    case "insert":
      return "vim.modeInsert";
    case "visual":
      return "vim.modeVisual";
    case "visual-line":
      return "vim.modeVisualLine";
    case "operator-pending":
      return "vim.modeOperator";
    case "normal":
      return "vim.modeNormal";
  }
}

function modeTone(mode: VimMode): "neutral" | "accent" | "warning" | "info" {
  switch (mode) {
    case "insert":
      return "accent";
    case "visual":
    case "visual-line":
      return "warning";
    case "operator-pending":
      return "info";
    case "normal":
      return "neutral";
  }
}

export function VimModeIndicator() {
  const { t } = useI18n();
  const { vimHost } = useCommandHost();
  const enabled = useSyncExternalStore(
    (listener) => vimHost.subscribe(listener),
    () => vimHost.enabled,
    () => false,
  );
  const state = useSyncExternalStore(
    (listener) => vimHost.subscribe(listener),
    () => vimHost.getState(),
    () => vimHost.getState(),
  );

  if (!enabled) {
    return null;
  }

  const label = t(modeLabelKey(state.mode));
  const pending = formatPendingSequence(state);

  return (
    <div aria-label={t("vim.statusLabel")} className="lode-vim-indicator" role="status">
      <Badge tone={modeTone(state.mode)}>{pending === "" ? label : `${label} · ${pending}`}</Badge>
    </div>
  );
}
