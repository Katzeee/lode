// Purpose: Exposes the model commands an editor can run using a command scope.

import * as alias from "../commands/alias.ts";
import * as deletion from "../commands/delete.ts";
import * as done from "../commands/done.ts";
import * as homepage from "../commands/homepage.ts";
import * as inline from "../commands/inline.ts";
import * as merge from "../commands/merge.ts";
import * as optionalFields from "../commands/optional-fields.ts";
import * as outline from "../commands/outline.ts";
import * as ownership from "../commands/ownership.ts";
import * as reference from "../commands/reference.ts";
import * as roles from "../commands/roles.ts";
import * as search from "../commands/search.ts";
import * as split from "../commands/split.ts";
import * as tags from "../commands/tags.ts";
import * as text from "../commands/text.ts";
import * as values from "../commands/values.ts";
import * as views from "../commands/views.ts";
import { editorCommand } from "./command-scope.ts";
import * as journal from "./journal.ts";
import * as journalDefaults from "./journal-defaults.ts";
import * as navigation from "./navigation.ts";

export const findOrCreateJournalPart = editorCommand(journal.findOrCreateJournalPart);
export const findOrCreateAdjacentJournalPart = editorCommand(journal.findOrCreateAdjacentJournalPart);
export const addJournalDefaultTag = editorCommand(journalDefaults.addJournalDefaultTag);
export const removeJournalDefaultTag = editorCommand(journalDefaults.removeJournalDefaultTag);
export const pin = editorCommand(navigation.pin);
export const unpin = editorCommand(navigation.unpin);
export const addWorkspaceArea = editorCommand(navigation.addWorkspaceArea);
export const removeWorkspaceArea = editorCommand(navigation.removeWorkspaceArea);
export const reorderNavigation = editorCommand(navigation.reorderNavigation);

export const convertToSearch = editorCommand(search.convertToSearch);
export const convertToPlainNode = editorCommand(search.convertToPlainNode);
export const setSearchQuery = editorCommand(search.setSearchQuery);

export const setNodeView = editorCommand(views.setNodeView);
export const setViewType = editorCommand(views.setViewType);
export const setViewSort = editorCommand(views.setViewSort);
export const setViewFilters = editorCommand(views.setViewFilters);
export const setViewColumns = editorCommand(views.setViewColumns);
export const savePersonalViewAsDefault = editorCommand(views.savePersonalViewAsDefault);
export const discardPersonalView = editorCommand(views.discardPersonalView);
export const addWorkspaceEditor = editorCommand(views.addWorkspaceEditor);
export const removeWorkspaceEditor = editorCommand(views.removeWorkspaceEditor);

export const addSupertagSearchTab = editorCommand(homepage.addSupertagSearchTab);
export const addSupertagNoteTab = editorCommand(homepage.addSupertagNoteTab);
export const addSupertagReferenceTab = editorCommand(homepage.addSupertagReferenceTab);
export const removeSupertagTab = editorCommand(homepage.removeSupertagTab);
export const reorderSupertagTab = editorCommand(homepage.reorderSupertagTab);

export const addOptionalField = editorCommand(optionalFields.addOptionalField);
export const createOptionalField = editorCommand(optionalFields.createOptionalField);
export const removeOptionalField = editorCommand(optionalFields.removeOptionalField);
export const moveFieldToOptional = editorCommand(optionalFields.moveFieldToOptional);
export const promoteOptionalFieldToTemplate = editorCommand(optionalFields.promoteOptionalFieldToTemplate);
export const insertOptionalField = editorCommand(optionalFields.insertOptionalField);

export const setShowCheckbox = editorCommand(done.setShowCheckbox);
export const setDone = editorCommand(done.setDone);
export const toggleDone = editorCommand(done.toggleDone);
export const cycleDoneState = editorCommand(done.cycleDoneState);
export const setDoneStateMapping = editorCommand(done.setDoneStateMapping);
export const clearDoneStateMapping = editorCommand(done.clearDoneStateMappingCommand);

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
export const insertReference = editorCommand(reference.insertReference);
export const publish = editorCommand(ownership.publish);
export const convertToSupertag = editorCommand(roles.convertToSupertag);
export const enter = editorCommand(split.enter);
export const addTag = editorCommand(tags.addTag);
export const createAndApplyTag = editorCommand(tags.createAndApplyTag);
export const createSupertag = editorCommand(tags.createSupertag);
export const removeTag = editorCommand(tags.removeTag);
export const tagFromText = editorCommand(tags.tagFromText);
export const editLineText = editorCommand(text.editLineText);
export const editText = editorCommand(text.editText);
export const enterReference = editorCommand(values.enterReference);
export const replaceFieldValue = editorCommand(values.replaceFieldValue);
