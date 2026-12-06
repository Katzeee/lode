// Purpose: Names the nominal node kinds storage preserves and document-type transitions.

import type { CommandId } from "./command-id.ts";

/**
 * Nominal node kinds: storage preserves every kind even when no operation creates it yet;
 * a contextual role such as supertag is never a kind.
 */
export const KINDS = [
  "chat",
  "tuple",
  "workspace",
  "viewDef",
  "associatedData",
  "placeholder",
  "hotkey",
  "codeblock",
  "code",
  "search",
  "url",
  "command",
  "chatbot",
  "mcpServer",
  "transcript",
  "transcriptLine",
  "extension",
  "visual",
  "recording",
  "settingsSection",
  "journal",
  "journalPart",
  "settings",
  "tagDef",
  "attrDef",
  "metanode",
  "group",
  "home",
  "syntax",
  "stackFrame",
  "aiMessage",
  "aiConversation",
  "systemTool",
  "markdown",
] as const;

export type Kind = (typeof KINDS)[number];

/**
 * A pure document-type assignment recorded by a command, independent of role markers and view/query
 * payloads. A search activation carries its own generation id so reconverting starts a fresh query.
 */
export type KindChange =
  | { readonly type: "plain" }
  | { readonly type: "kind"; readonly kind: Exclude<Kind, "search"> }
  | { readonly type: "search"; readonly generation: CommandId };

/** A search created or copied with a creation query uses `"creation"`; in-place conversions use their command id. */
export type SearchGeneration = CommandId | "creation";
