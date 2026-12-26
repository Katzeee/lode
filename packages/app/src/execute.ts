// Purpose: Dispatches transport-agnostic App API methods against a hot Workspace replica and QueryPort.

import type { CommandOrigin, Workspace } from "@lode/core";
import { LodeAppError, type AppMethod, type AppMethodMap } from "./contract.ts";
import {
  fieldSetUseCase,
  historyRedoUseCase,
  historyStatusUseCase,
  historyUndoUseCase,
  importUseCase,
  tagAddUseCase,
  tagRemoveUseCase,
} from "./extra-mutations.ts";
import { addUseCase, doneUseCase, editUseCase, journalUseCase, moveUseCase, removeUseCase } from "./mutations.ts";
import type { QueryPort } from "./ports.ts";
import {
  exportUseCase,
  listFieldsUseCase,
  listTagsUseCase,
  queryUseCase,
  searchUseCase,
  showUseCase,
} from "./reads.ts";

export type ExecuteAppOptions = Readonly<{
  origin?: CommandOrigin;
  now?: Date;
}>;

/** Exhaustively executes one App API method against `workspace` and `queryPort`. */
export async function executeAppMethod<M extends AppMethod>(
  workspace: Workspace,
  queryPort: QueryPort,
  method: M,
  params: AppMethodMap[M]["params"],
  options: ExecuteAppOptions = {},
): Promise<AppMethodMap[M]["result"]> {
  const origin: CommandOrigin = options.origin ?? "automation";
  const now = options.now;
  const run = async (): Promise<unknown> => {
    switch (method) {
      case "show":
        return showUseCase(workspace, params as AppMethodMap["show"]["params"], now);
      case "search":
        return searchUseCase(workspace, queryPort, params as AppMethodMap["search"]["params"]);
      case "query":
        return queryUseCase(workspace, params as AppMethodMap["query"]["params"], now);
      case "tag.list":
        return listTagsUseCase(workspace);
      case "field.list":
        return listFieldsUseCase(workspace);
      case "add":
        return addUseCase(workspace, params as AppMethodMap["add"]["params"], origin, now);
      case "journal":
        return journalUseCase(workspace, params as AppMethodMap["journal"]["params"], origin, now);
      case "edit":
        return editUseCase(workspace, params as AppMethodMap["edit"]["params"], origin, now);
      case "done":
        return doneUseCase(workspace, params as AppMethodMap["done"]["params"], origin, now);
      case "move":
        return moveUseCase(workspace, params as AppMethodMap["move"]["params"], origin, now);
      case "remove":
        return removeUseCase(workspace, params as AppMethodMap["remove"]["params"], origin, now);
      case "tag.add":
        return tagAddUseCase(workspace, params as AppMethodMap["tag.add"]["params"], origin, now);
      case "tag.remove":
        return tagRemoveUseCase(workspace, params as AppMethodMap["tag.remove"]["params"], origin, now);
      case "field.set":
        return fieldSetUseCase(workspace, params as AppMethodMap["field.set"]["params"], origin, now);
      case "export":
        return exportUseCase(workspace, params as AppMethodMap["export"]["params"], now);
      case "import":
        return importUseCase(workspace, params as AppMethodMap["import"]["params"], origin, now);
      case "history.status":
        return historyStatusUseCase(workspace);
      case "history.undo":
        return historyUndoUseCase(workspace);
      case "history.redo":
        return historyRedoUseCase(workspace);
      default: {
        const exhaustive: never = method;
        throw new LodeAppError("UNSUPPORTED", `Unsupported App API method: ${String(exhaustive)}`);
      }
    }
  };
  return (await run()) as AppMethodMap[M]["result"];
}
