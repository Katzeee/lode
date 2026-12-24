// Purpose: Persists and validates VS Code/Zed-style user keybinding overrides (`key`, `command | null`, `when`, `platform`) and compiles the live desktop ConditionalKeymap.

import { useSyncExternalStore } from "react";
import {
  tryParseContextPredicate,
  tryParseKeySequence,
  type ConditionalKeyBinding,
  type ConditionalKeymap,
  type KeyPlatform,
} from "@cairn/input";
import {
  buildDesktopKeymap,
  isDesktopActionId,
  registerActiveKeymapProvider,
  type DesktopActionId,
} from "./keybindings.ts";

export type UserKeybindingEntry = Readonly<{
  /** Space-separated chord sequence (e.g. `"space e"`, `"space f f"`, `"mod-b"`). */
  key: string;
  /** Target DesktopActionId to run, or `null` to unbind matching lower-precedence defaults. */
  command: DesktopActionId | null;
  /** Optional boolean context predicate (e.g. `"vimEnabled && vimMode == normal"`). */
  when?: string;
  /** Optional platform filter (`"mac"` | `"other"`). */
  platform?: KeyPlatform;
}>;

export type ValidatedUserKeybinding =
  Readonly<{ ok: true; binding: ConditionalKeyBinding<DesktopActionId> }> | Readonly<{ ok: false; error: string }>;

const STORAGE_KEY = "lode:user-keybindings:v1";

function getBrowserStorage(): Storage | undefined {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined" ? window.localStorage : undefined;
}

export function validateUserKeybinding(entry: UserKeybindingEntry): ValidatedUserKeybinding {
  if (entry.command !== null && !isDesktopActionId(entry.command)) {
    return { ok: false, error: `Unknown command '${String(entry.command)}'` };
  }
  const seq = tryParseKeySequence(entry.key);
  if (!seq.ok) {
    return { ok: false, error: `Invalid key '${entry.key}': ${seq.error}` };
  }
  if (entry.when !== undefined && entry.when.trim().length > 0) {
    const pred = tryParseContextPredicate(entry.when);
    if (!pred.ok) {
      return { ok: false, error: `Invalid when '${entry.when}': ${pred.error}` };
    }
    return {
      ok: true,
      binding: {
        sequence: seq.sequence,
        action: entry.command,
        when: pred.predicate,
        platform: entry.platform,
        source: "user",
      },
    };
  }
  return {
    ok: true,
    binding: {
      sequence: seq.sequence,
      action: entry.command,
      platform: entry.platform,
      source: "user",
    },
  };
}

export function compileUserKeybindings(
  entries: readonly UserKeybindingEntry[],
): Readonly<{ bindings: readonly ConditionalKeyBinding<DesktopActionId>[]; errors: readonly string[] }> {
  const bindings: ConditionalKeyBinding<DesktopActionId>[] = [];
  const errors: string[] = [];
  for (const entry of entries) {
    const validated = validateUserKeybinding(entry);
    if (validated.ok) {
      bindings.push(validated.binding);
    } else {
      errors.push(validated.error);
    }
  }
  return { bindings, errors };
}

function loadInitialEntries(): readonly UserKeybindingEntry[] {
  try {
    const raw = getBrowserStorage()?.getItem(STORAGE_KEY);
    if (raw === null || raw === undefined) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const entries: UserKeybindingEntry[] = [];
    for (const item of parsed) {
      if (
        typeof item === "object" &&
        item !== null &&
        typeof (item as { key?: unknown }).key === "string" &&
        ((item as { command?: unknown }).command === null ||
          typeof (item as { command?: unknown }).command === "string")
      ) {
        const candidate = item as {
          key: string;
          command: DesktopActionId | null;
          when?: unknown;
          platform?: unknown;
        };
        entries.push({
          key: candidate.key,
          command: candidate.command,
          ...(typeof candidate.when === "string" ? { when: candidate.when } : {}),
          ...(candidate.platform === "mac" || candidate.platform === "other" ? { platform: candidate.platform } : {}),
        });
      }
    }
    return entries;
  } catch {
    return [];
  }
}

let currentEntries: readonly UserKeybindingEntry[] = loadInitialEntries();
let currentKeymap: ConditionalKeymap<DesktopActionId> = buildDesktopKeymap(
  compileUserKeybindings(currentEntries).bindings,
);
const listeners = new Set<() => void>();

registerActiveKeymapProvider(() => currentKeymap);

function persistEntries(entries: readonly UserKeybindingEntry[]): void {
  try {
    const storage = getBrowserStorage();
    if (storage === undefined) {
      return;
    }
    if (entries.length === 0) {
      storage.removeItem(STORAGE_KEY);
    } else {
      storage.setItem(STORAGE_KEY, JSON.stringify(entries));
    }
  } catch {
    // Ignore storage quota / sandbox errors; in-memory bindings remain active for this session.
  }
}

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function readUserKeybindings(): readonly UserKeybindingEntry[] {
  return currentEntries;
}

export function getActiveDesktopKeymap(): ConditionalKeymap<DesktopActionId> {
  return currentKeymap;
}

export function setUserKeybindings(entries: readonly UserKeybindingEntry[]): readonly string[] {
  const { bindings, errors } = compileUserKeybindings(entries);
  currentEntries = [...entries];
  currentKeymap = buildDesktopKeymap(bindings);
  persistEntries(currentEntries);
  emit();
  return errors;
}

export function resetUserKeybindings(): void {
  if (currentEntries.length === 0) {
    return;
  }
  currentEntries = [];
  currentKeymap = buildDesktopKeymap();
  persistEntries(currentEntries);
  emit();
}

export function subscribeUserKeybindings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useUserKeybindings(): readonly UserKeybindingEntry[] {
  return useSyncExternalStore(subscribeUserKeybindings, readUserKeybindings, readUserKeybindings);
}

export function useActiveDesktopKeymap(): ConditionalKeymap<DesktopActionId> {
  return useSyncExternalStore(subscribeUserKeybindings, getActiveDesktopKeymap, getActiveDesktopKeymap);
}
