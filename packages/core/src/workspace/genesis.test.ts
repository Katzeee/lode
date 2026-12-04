// Purpose: Guards that replicas running genesis independently merge into one set of present system nodes with their roles.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { isPresent } from "../graph/presence.ts";
import { SYSTEM_ROLES } from "../graph/system-nodes.ts";
import { newDocId } from "../store/doc-id.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";
import { genesis, readGenesis } from "./genesis.ts";

test("independent genesis of one document writes identical bytes and merges to one set", () => {
  const docId = newDocId();
  const store = genesis(docId);
  const { doc: a } = store;
  const { doc: b } = genesis(docId);
  deepStrictEqual(a.export({ mode: "snapshot" }), b.export({ mode: "snapshot" }));

  a.import(b.export({ mode: "update" }));
  const { system } = readGenesis(a);
  const graph = { store, system };
  for (const role of SYSTEM_ROLES) {
    strictEqual(isPresent(graph, system[role]), true, role);
  }
  for (const id of store.ownership.ids()) {
    strictEqual(store.ownership.incarnationParents(id).length, 1, id);
  }
  deepStrictEqual(
    ["supertag", "fieldDefinition", "metaTemplate", "options", "tags"].map((role) => {
      const node = system[role as keyof typeof system];
      return [isSupertag(graph, node), isFieldDefinition(graph, node)];
    }),
    [
      [true, false],
      [true, false],
      [true, false],
      [false, true],
      [false, true],
    ],
  );
});
