// Purpose: Renders the standalone local Profile App Preferences page decoupled from workspace CRDT documents.

import { Flex, List, Page, PageBar, SegmentedControl, Select, Switch, Text } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import {
  setAppearance,
  setCollapseHiddenFields,
  setLocalePreference,
  setVimCursorBlink,
  setVimMode,
  useUiPreferences,
  type AppearancePreference,
  type LocalePreference,
} from "./ui-preferences.ts";

export function PreferencesPage() {
  const { t } = useI18n();
  const prefs = useUiPreferences();

  return (
    <Page.Root width="reading">
      <PageBar.Root rowAlignment="pane">
        <PageBar.Title>{t("settings.preferencesTitle")}</PageBar.Title>
      </PageBar.Root>

      <Page.Content>
        <Flex direction="column" gap="6">
          <Text size="caption" tone="muted">
            {t("settings.preferencesDescription")}
          </Text>

          <List.Section title={t("settings.appearanceSectionTitle")}>
            <List.Item
              control={
                <SegmentedControl.Root
                  onValueChange={(value) => setAppearance(value as AppearancePreference)}
                  size="sm"
                  value={prefs.appearance}
                >
                  <SegmentedControl.Item value="inherit">{t("settings.appearanceSystem")}</SegmentedControl.Item>
                  <SegmentedControl.Item value="light">{t("settings.appearanceLight")}</SegmentedControl.Item>
                  <SegmentedControl.Item value="dark">{t("settings.appearanceDark")}</SegmentedControl.Item>
                </SegmentedControl.Root>
              }
            >
              {t("settings.appearanceLabel")}
            </List.Item>

            <List.Item
              control={
                <Select.Root
                  onValueChange={(value) => setLocalePreference(value as LocalePreference)}
                  size="sm"
                  value={prefs.locale}
                >
                  <Select.Trigger />
                  <Select.Content>
                    <Select.Item value="auto">{t("settings.languageAuto")}</Select.Item>
                    <Select.Item value="en">{t("settings.languageEn")}</Select.Item>
                    <Select.Item value="zh-CN">{t("settings.languageZhCN")}</Select.Item>
                  </Select.Content>
                </Select.Root>
              }
            >
              {t("settings.languageLabel")}
            </List.Item>
          </List.Section>

          <List.Section title={t("settings.editorSectionTitle")}>
            <List.Item
              control={<Switch checked={prefs.collapseHiddenFields} onCheckedChange={setCollapseHiddenFields} />}
              description={t("settings.collapseHiddenFieldsDescription")}
            >
              {t("settings.collapseHiddenFieldsLabel")}
            </List.Item>

            <List.Item
              control={<Switch checked={prefs.vimMode} onCheckedChange={setVimMode} />}
              description={t("settings.vimModeDescription")}
            >
              {t("settings.vimModeLabel")}
            </List.Item>

            <List.Item
              control={
                <Switch checked={prefs.vimCursorBlink} disabled={!prefs.vimMode} onCheckedChange={setVimCursorBlink} />
              }
            >
              {t("settings.vimCursorBlinkLabel")}
            </List.Item>
          </List.Section>
        </Flex>
      </Page.Content>
    </Page.Root>
  );
}
