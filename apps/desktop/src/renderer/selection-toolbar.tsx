// Purpose: Renders the floating inline rich-text formatting toolbar anchored above the active text selection without stealing editor focus.

import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Flex, Icon, IconButton, Separator, Tooltip, type IconGlyph } from "@cairn/ui";
import { Bold, Code, Highlighter, Italic, RemoveFormatting, Strikethrough, Underline } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { MessageKey } from "../i18n/types.ts";
import { formatShortcut, type CommandId } from "./keybindings.ts";
import type { FormatMark } from "./line-document.ts";
import { computeSelectionToolbarPosition, type SelectionToolbarSession } from "./selection-toolbar-state.ts";

type FormatButtonSpec = Readonly<{
  format: FormatMark;
  icon: IconGlyph;
  labelKey: MessageKey;
  command: CommandId;
}>;

const FORMAT_BUTTONS: readonly FormatButtonSpec[] = [
  { format: "bold", icon: Bold, labelKey: "format.bold", command: "format.bold" },
  { format: "italic", icon: Italic, labelKey: "format.italic", command: "format.italic" },
  { format: "underline", icon: Underline, labelKey: "format.underline", command: "format.underline" },
  { format: "strike", icon: Strikethrough, labelKey: "format.strike", command: "format.strike" },
  { format: "code", icon: Code, labelKey: "format.code", command: "format.code" },
  { format: "highlight", icon: Highlighter, labelKey: "format.highlight", command: "format.highlight" },
];

type SelectionToolbarProps = Readonly<{
  session: SelectionToolbarSession | undefined;
  onDismiss: (editorId: symbol) => void;
}>;

export function SelectionToolbar({ session, onDismiss }: SelectionToolbarProps) {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (session === undefined) {
      return;
    }
    const reposition = () => {
      const panel = panelRef.current;
      if (panel === null) {
        return;
      }
      const rect = session.readAnchor();
      if (rect === undefined) {
        onDismiss(session.editorId);
        return;
      }
      const { left, top } = computeSelectionToolbarPosition(
        rect,
        { width: panel.offsetWidth || 260, height: panel.offsetHeight || 36 },
        { width: window.innerWidth, height: window.innerHeight },
      );
      panel.style.left = `${String(left)}px`;
      panel.style.top = `${String(top)}px`;
    };
    reposition();
    window.addEventListener("scroll", reposition, { capture: true, passive: true });
    window.addEventListener("resize", reposition, { passive: true });
    return () => {
      window.removeEventListener("scroll", reposition, { capture: true });
      window.removeEventListener("resize", reposition);
    };
  }, [session, onDismiss]);

  if (session === undefined) {
    return null;
  }

  const removeLabel = t("format.removeFormatting");

  return createPortal(
    <div
      aria-label={t("format.toolbarLabel")}
      className="lode-selection-toolbar"
      data-testid="selection-toolbar"
      onClick={(event) => {
        event.stopPropagation();
        event.preventDefault();
      }}
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      ref={panelRef}
      role="toolbar"
    >
      <Flex align="center" gap="1">
        {FORMAT_BUTTONS.map((spec) => {
          const active = session.formats.active[spec.format];
          const label = t(spec.labelKey as never);
          const shortcut = formatShortcut(spec.command);
          const tooltip = shortcut === "" ? label : `${label} (${shortcut})`;
          return (
            <Tooltip content={tooltip} key={spec.format}>
              <IconButton
                aria-label={label}
                aria-pressed={active}
                data-format={spec.format}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  session.onToggleFormat(spec.format);
                }}
                onMouseDown={(event) => event.preventDefault()}
                size="sm"
                variant={active ? "secondary" : "ghost"}
              >
                <Icon glyph={spec.icon} size="xs" />
              </IconButton>
            </Tooltip>
          );
        })}
        <Separator orientation="vertical" />
        <Tooltip content={removeLabel}>
          <IconButton
            aria-label={removeLabel}
            data-format="clear"
            disabled={!session.formats.hasAnyFormat}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              session.onClearFormatting();
            }}
            onMouseDown={(event) => event.preventDefault()}
            size="sm"
            variant="ghost"
          >
            <Icon glyph={RemoveFormatting} size="xs" />
          </IconButton>
        </Tooltip>
      </Flex>
    </div>,
    document.body,
  );
}
