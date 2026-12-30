// Purpose: Provides the active desktop locale, typed translator, and Cairn message table to React renderer components.

import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import type { CairnMessages } from "@cairn/ui";
import { useUiPreferences } from "../renderer/ui-preferences.ts";
import { createTranslator, getCatalog, resolveLocale, type Locale, type Translator } from "./index.ts";

type I18nValue = Readonly<{
  locale: Locale;
  t: Translator;
  cairnMessages: CairnMessages;
}>;

const I18nContext = createContext<I18nValue | null>(null);

export function detectRendererLocale(): Locale {
  return resolveLocale(navigator.languages.length > 0 ? navigator.languages : navigator.language);
}

export function I18nProvider({ locale, children }: Readonly<{ locale?: Locale; children: ReactNode }>) {
  const { locale: preferredLocale } = useUiPreferences();
  const activeLocale = locale ?? (preferredLocale === "auto" ? detectRendererLocale() : preferredLocale);
  const value = useMemo<I18nValue>(
    () => ({
      locale: activeLocale,
      t: createTranslator(activeLocale),
      cairnMessages: getCatalog(activeLocale).cairn,
    }),
    [activeLocale],
  );

  useEffect(() => {
    document.documentElement.lang = activeLocale;
  }, [activeLocale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (value === null) {
    throw new Error("useI18n must be used inside I18nProvider");
  }
  return value;
}
