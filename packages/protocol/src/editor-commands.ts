// Purpose: Derives the complete EditorCommand union, kind keys, and result map from the single-table command specs.

import type { EditorDomainCommandSpecs } from "./editor-commands-domain.ts";
import type { EditorMovedOccurrenceResult, EditorOutlineCommandSpecs } from "./editor-commands-outline.ts";
import type { ResultMapFromSpecs, TaggedUnionFromSpecs } from "./spec.ts";

export type { EditorDomainCommandSpecs, EditorMovedOccurrenceResult, EditorOutlineCommandSpecs };

export type EditorCommandSpecs = EditorOutlineCommandSpecs & EditorDomainCommandSpecs;
export type EditorCommandKind = keyof EditorCommandSpecs;
export type EditorCommand = TaggedUnionFromSpecs<EditorCommandSpecs>;
export type EditorCommandResultMap = ResultMapFromSpecs<EditorCommandSpecs>;
