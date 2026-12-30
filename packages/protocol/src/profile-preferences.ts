// Purpose: Defines the single source of truth for local profile preferences schema, defaults, and normalization.

export type AppearancePreference = "inherit" | "light" | "dark";
export type LocalePreference = "auto" | "en" | "zh-CN";

export type ProfilePreferences = Readonly<{
  appearance: AppearancePreference;
  locale: LocalePreference;
  collapseHiddenFields: boolean;
  vimMode: boolean;
  vimCursorBlink: boolean;
}>;

export const DEFAULT_PROFILE_PREFERENCES: ProfilePreferences = {
  appearance: "inherit",
  locale: "auto",
  collapseHiddenFields: false,
  vimMode: false,
  vimCursorBlink: true,
};

export function normalizeProfilePreferences(raw: unknown): ProfilePreferences {
  if (typeof raw !== "object" || raw === null) {
    return DEFAULT_PROFILE_PREFERENCES;
  }
  const value = raw as Partial<Record<keyof ProfilePreferences, unknown>>;
  const appearance: AppearancePreference =
    value.appearance === "light" || value.appearance === "dark" || value.appearance === "inherit"
      ? value.appearance
      : DEFAULT_PROFILE_PREFERENCES.appearance;
  const locale: LocalePreference =
    value.locale === "en" || value.locale === "zh-CN" || value.locale === "auto"
      ? value.locale
      : DEFAULT_PROFILE_PREFERENCES.locale;
  return {
    appearance,
    locale,
    collapseHiddenFields: value.collapseHiddenFields === true,
    vimMode: value.vimMode === true,
    vimCursorBlink: value.vimCursorBlink !== false,
  };
}

export function sameProfilePreferences(a: ProfilePreferences, b: ProfilePreferences): boolean {
  return (Object.keys(DEFAULT_PROFILE_PREFERENCES) as (keyof ProfilePreferences)[]).every((key) => a[key] === b[key]);
}
