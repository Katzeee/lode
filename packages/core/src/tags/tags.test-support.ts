// Purpose: Builds tagged nodes for tag-read tests: named supertags and hosts with CRDT-native tag entries.

import { readDocId } from "../store/doc-id.ts";
import { support, tagEntries } from "../store/facts.ts";
import { command, id, type Replica } from "../graph/graph.test-support.ts";
import { writableName } from "../graph/content.ts";

/** Names `names` in one command. */
export function name(r: Replica, ...names: string[]): void {
  command(r, [], (cmd) => {
    for (const each of names) {
      writableName(r, id(each)).insert(0, each);
      support.write(r.store, id(each), cmd);
    }
  });
}

/** Gives `host` active tag entries for `values` in order, in one command. */
export function tag(r: Replica, host: string, values: string[]): void {
  const localDoc = readDocId(r.store.doc)!;
  command(r, [], (cmd) => {
    support.write(r.store, id(host), cmd);
    for (const value of values) {
      tagEntries.add(r.store, id(host), { workspace: localDoc, node: id(value) }, cmd);
    }
  });
}

/** Makes each of `names` a named supertag. */
export function supertags(r: Replica, ...names: string[]): void {
  name(r, ...names);
  for (const each of names) {
    tag(r, each, ["supertag"]);
  }
}
