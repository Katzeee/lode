// Purpose: Renders the inline IANA timezone picker control for the workspace Time Zone field tuple.

import { useMemo, useState, type KeyboardEvent } from "react";
import {
  normalizeIanaTimezone,
  systemIanaTimezone,
  type Outline,
  type WorkspaceTimezoneSetting,
} from "@lode/core/client";
import { Button, Icon, PickerPopover, Text, type SuggestionItem } from "@cairn/ui";
import { Check, ChevronDown, Globe } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { plainText } from "./workspace-helpers.ts";

type TimezonePickerItem = SuggestionItem & Readonly<{ setting: WorkspaceTimezoneSetting }>;

type FieldTimezonePickerProps = Readonly<{
  replica: EditorWorkspace;
  outline: Outline | undefined;
  closing: boolean;
  onClose?: () => void;
}>;

function readTupleTimezone(outline: Outline | undefined): WorkspaceTimezoneSetting {
  for (const row of outline?.rows ?? []) {
    const canonical = normalizeIanaTimezone(plainText(row.name));
    if (canonical !== undefined) {
      return { mode: "manual", timezone: canonical };
    }
  }
  return { mode: "auto" };
}

function supportedIanaTimezones(): readonly string[] {
  const zones = new Set<string>(["UTC"]);
  const intlWithSupported = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  if (typeof intlWithSupported.supportedValuesOf === "function") {
    for (const zone of intlWithSupported.supportedValuesOf("timeZone")) {
      zones.add(zone);
    }
  }
  zones.add(systemIanaTimezone());
  return [...zones].sort((a, b) => a.localeCompare(b));
}

const ALL_TIMEZONES = supportedIanaTimezones();

export function FieldTimezonePicker({ replica, outline, closing, onClose }: FieldTimezonePickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const current = useMemo(() => readTupleTimezone(outline), [outline]);
  const systemZone = systemIanaTimezone();
  const activeLabel = current.mode === "manual" ? current.timezone : t("settings.timezoneAuto", systemZone);

  const items = useMemo<readonly TimezonePickerItem[]>(() => {
    const needle = query.trim().toLowerCase();
    const out: TimezonePickerItem[] = [];
    const autoLabel = t("settings.timezoneUseAuto");
    if (
      needle === "" ||
      autoLabel.toLowerCase().includes(needle) ||
      "auto".includes(needle) ||
      systemZone.toLowerCase().includes(needle)
    ) {
      out.push({
        id: "__auto__",
        label: autoLabel,
        description: systemZone,
        setting: { mode: "auto" },
        leading: <Icon glyph={Globe} size="xs" />,
        trailing: current.mode === "auto" ? <Icon glyph={Check} size="xs" /> : undefined,
      });
    }
    for (const zone of ALL_TIMEZONES) {
      if (needle !== "" && !zone.toLowerCase().includes(needle)) {
        continue;
      }
      out.push({
        id: zone,
        label: zone,
        setting: { mode: "manual", timezone: zone },
        trailing: current.mode === "manual" && current.timezone === zone ? <Icon glyph={Check} size="xs" /> : undefined,
      });
    }
    return out;
  }, [current, query, systemZone, t]);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!closing && current.mode === "manual" && (event.key === "Backspace" || event.key === "Delete")) {
      event.preventDefault();
      void replica.dispatch({ kind: "setWorkspaceTimezone", setting: { mode: "auto" } });
    }
  };

  return (
    <PickerPopover
      align="start"
      emptyLabel={t("settings.timezoneNoMatches")}
      items={items}
      label={t("settings.timezoneLabel")}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          setQuery("");
          onClose?.();
        }
      }}
      onQueryChange={setQuery}
      onSelect={(item) => {
        void replica.dispatch({ kind: "setWorkspaceTimezone", setting: item.setting });
      }}
      open={open}
      placeholder={t("settings.timezoneSearchPlaceholder")}
      query={query}
      size="md"
      trigger={
        <Button disabled={closing} onKeyDown={handleKeyDown} size="sm" variant="ghost">
          <Text size="label" tone={current.mode === "auto" ? "subtle" : "default"}>
            {activeLabel}
          </Text>
          <Icon glyph={ChevronDown} size="xs" />
        </Button>
      }
    />
  );
}
