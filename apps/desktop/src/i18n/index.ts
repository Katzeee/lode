// Purpose: Resolves system locales and exposes typed message lookup shared by Electron main and renderer processes.

import { enMessages } from "./messages/en.ts";
import { zhCNMessages } from "./messages/zh-CN.ts";
import type { Locale, MessageCatalog, MessageKey, MessageParams, Translator } from "./types.ts";

export type { Locale, MessageCatalog, MessageKey, MessageParams, Translator };

export const supportedLocales: readonly Locale[] = ["zh-CN", "en"];
export const defaultLocale: Locale = "en";

const catalogs: Readonly<Record<Locale, MessageCatalog>> = {
  "zh-CN": zhCNMessages,
  en: enMessages,
};

function matchLocale(tag: string): Locale | undefined {
  const normalized = tag.trim().toLowerCase().replaceAll("_", "-");
  if (normalized === "") {
    return undefined;
  }
  if (normalized === "zh" || normalized.startsWith("zh-")) {
    return "zh-CN";
  }
  return normalized === "en" || normalized.startsWith("en-") ? "en" : undefined;
}

export function resolveLocale(preferred?: string | readonly string[]): Locale {
  const candidates = preferred === undefined ? [] : typeof preferred === "string" ? [preferred] : preferred;
  for (const candidate of candidates) {
    const matched = matchLocale(candidate);
    if (matched !== undefined) {
      return matched;
    }
  }
  return defaultLocale;
}

export function getCatalog(locale: Locale): MessageCatalog {
  return catalogs[locale];
}

export function createTranslator(locale: Locale): Translator {
  const strings = catalogs[locale].strings;
  const translate = <K extends MessageKey>(key: K, ...params: MessageParams<K>): string => {
    const entry = strings[key];
    return typeof entry === "function" ? (entry as (...args: unknown[]) => string)(...params) : entry;
  };
  return Object.assign(translate, { locale });
}
