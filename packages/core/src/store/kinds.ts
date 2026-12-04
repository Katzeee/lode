// Purpose: Names the nominal node kinds storage preserves.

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
