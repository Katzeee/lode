// Purpose: Exposes the model commands an editor can run using a command scope.

import * as alias from "../commands/alias.ts";
import * as deletion from "../commands/delete.ts";
import * as inline from "../commands/inline.ts";
import * as merge from "../commands/merge.ts";
import * as outline from "../commands/outline.ts";
import * as ownership from "../commands/ownership.ts";
import * as roles from "../commands/roles.ts";
import * as split from "../commands/split.ts";
import * as tags from "../commands/tags.ts";
import * as text from "../commands/text.ts";
import * as values from "../commands/values.ts";
import { editorCommand } from "./command-scope.ts";
import { findOrCreateJournalPart as journalPart } from "./journal.ts";
import * as navigation from "./navigation.ts";

export const findOrCreateJournalPart = editorCommand(journalPart);
export const pin = editorCommand(navigation.pin);
export const unpin = editorCommand(navigation.unpin);
export const addWorkspaceArea = editorCommand(navigation.addWorkspaceArea);
export const removeWorkspaceArea = editorCommand(navigation.removeWorkspaceArea);
export const reorderNavigation = editorCommand(navigation.reorderNavigation);

export const removeAlias = editorCommand(alias.removeAlias);
export const setAlias = editorCommand(alias.setAlias);
export const deleteFromOwner = editorCommand(deletion.deleteFromOwner);
export const deleteOccurrence = editorCommand(deletion.deleteOccurrence);
export const deleteText = editorCommand(inline.deleteText);
export const unlink = editorCommand(inline.unlink);
export const mergeBackward = editorCommand(merge.mergeBackward);
export const mergeForward = editorCommand(merge.mergeForward);
export const create = editorCommand(outline.create);
export const indent = editorCommand(outline.indent);
export const move = editorCommand(outline.move);
export const outdent = editorCommand(outline.outdent);
export const promote = editorCommand(ownership.promote);
export const publish = editorCommand(ownership.publish);
export const convertToSupertag = editorCommand(roles.convertToSupertag);
export const enter = editorCommand(split.enter);
export const addTag = editorCommand(tags.addTag);
export const createAndApplyTag = editorCommand(tags.createAndApplyTag);
export const removeTag = editorCommand(tags.removeTag);
export const tagFromText = editorCommand(tags.tagFromText);
export const editLineText = editorCommand(text.editLineText);
export const editText = editorCommand(text.editText);
export const enterReference = editorCommand(values.enterReference);
