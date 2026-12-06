// Purpose: Assigns deterministic Cairn palette hues to supertags and resolves the bullet tint for tagged or supertag rows.

import { isProjected, type NodeAddress, type NodeHeader } from "@lode/core";
import type { Hue } from "@cairn/ui";
import { plainText } from "./workspace-helpers.ts";

const SUPERTAG_HUES: readonly Hue[] = ["blue", "violet", "pink", "teal", "green", "orange", "red", "yellow"];

// Built-in journal tags stay neutral so calendar views remain calm while user supertags carry color.
const NEUTRAL_SUPERTAG_NAMES = new Set(["day", "week", "month", "year"]);

function canonicalId(address: NodeAddress): string {
  let current = address;
  while (isProjected(current)) {
    current = current.source;
  }
  return current;
}

function hashKey(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index++) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function isNeutralTagName(name: string | undefined): boolean {
  return name !== undefined && NEUTRAL_SUPERTAG_NAMES.has(name.trim().toLowerCase());
}

export function supertagHue(address: NodeAddress, name?: string): Hue | undefined {
  return isNeutralTagName(name) ? undefined : SUPERTAG_HUES[hashKey(canonicalId(address)) % SUPERTAG_HUES.length];
}

export function supertagHueByName(name: string): Hue | undefined {
  const normalized = name.trim().toLowerCase();
  return normalized === "" || isNeutralTagName(normalized)
    ? undefined
    : SUPERTAG_HUES[hashKey(normalized) % SUPERTAG_HUES.length];
}

export function resolveRowBulletHue(
  node: NodeAddress,
  header: Pick<NodeHeader, "isSupertag" | "name" | "tags">,
): Hue | undefined {
  if (header.isSupertag) {
    return supertagHue(node, plainText(header.name));
  }
  // Intentional difference: the reference system segments colors for multiple tags. A single hue
  // keeps the marker legible at its small size, with each applied tag's color still visible in its chip.
  for (const tag of header.tags) {
    const hue = supertagHue(tag.node, plainText(tag.name));
    if (hue !== undefined) {
      return hue;
    }
  }
  return undefined;
}
