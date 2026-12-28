// Purpose: Guards read-only ad-hoc SearchClauseSpec evaluation across supertags, inherited tags, fields, done states, and combinators.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  appendSearchClause,
  addFieldOption,
  addTag,
  convertToSearch,
  createFieldDefinition,
  createSupertag,
  createTuple,
  createWithText,
  ensureFieldTuple,
  replaceFieldValue,
  setFieldValues,
  setDone,
  setShowCheckbox,
  setSearchExpression,
  type SearchClauseSpec,
} from "../index.ts";

test("evaluateSearchClauses matches inherited supertags, fields, done states, and boolean combinators without writing", () => {
  const w = Workspace.create(1n, { name: "EvalSpec" });
  try {
    const work = w.execute(createSupertag, "Work");
    const anime = w.execute(createSupertag, "Anime");
    ok(w.execute(addTag, [anime], work));
    const status = w.execute(createFieldDefinition, "Status", { dataType: "options" })!;
    const watching = w.execute(addFieldOption, status, "Watching")!;
    const finished = w.execute(addFieldOption, status, "Finished")!;
    ok(w.execute(createTuple, work, { id: status }));

    const a = w.execute(createWithText, w.system.home, [{ insert: "Frieren" }])!;
    ok(w.execute(addTag, [a], anime));
    ok(w.execute(setShowCheckbox, a, true));
    const aTuple = w.execute(ensureFieldTuple, a, { id: status })!;
    ok(w.execute(replaceFieldValue, aTuple, watching));

    const b = w.execute(createWithText, w.system.home, [{ insert: "Monster" }])!;
    ok(w.execute(addTag, [b], anime));
    ok(w.execute(setShowCheckbox, b, true));
    ok(w.execute(setDone, b, true));
    const bTuple = w.execute(ensureFieldTuple, b, { id: status })!;
    ok(w.execute(replaceFieldValue, bTuple, finished));

    const versionBefore = w.version();

    // Inherited supertag match.
    const allWorks = w.evaluateSearchClauses([{ type: "supertag", tag: work }]);
    strictEqual(allWorks.length, 2);

    // Exact field value match + done filter.
    const watchingAnime = w.evaluateSearchClauses([
      { type: "supertag", tag: anime },
      { type: "field", field: status, match: { kind: "equals", value: watching } },
      { type: "done", done: false },
    ]);
    deepStrictEqual(
      watchingAnime.map((m) => m.node),
      [a],
    );

    // Text + NOT combinator.
    const notFrieren = w.evaluateSearchClauses([
      { type: "supertag", tag: work },
      { type: "not", clause: { type: "text", text: "frieren" } },
    ]);
    deepStrictEqual(
      notFrieren.map((m) => m.node),
      [b],
    );

    // Pure read: CRDT version must not advance.
    deepStrictEqual(w.version(), versionBefore);

    // Date literal field text predicate matches identically in both evaluateSearchClauses and saved LiveSearch.
    const dayField = w.execute(createFieldDefinition, "Day", { dataType: "date" })!;
    const dayTuple = w.execute(ensureFieldTuple, a, { id: dayField })!;
    ok(w.execute(setFieldValues, dayTuple, [{ kind: "date", iso: "2026-12-27" }]));
    const dateClauses = [
      { type: "supertag" as const, tag: work },
      { type: "field" as const, field: dayField, match: { kind: "text" as const, value: "2026-12-27" } },
    ];
    const adhocDate = w.evaluateSearchClauses(dateClauses);
    deepStrictEqual(
      adhocDate.map((m) => m.node),
      [a],
    );
    const savedSearch = w.execute(createWithText, w.system.home, [{ insert: "ByDay" }])!;
    ok(w.execute(convertToSearch, { parent: w.system.home, node: savedSearch }, dateClauses));
    const version = w.version();
    const invalid = { type: "field", field: status, match: { kind: "bogus" } } as unknown as SearchClauseSpec;
    strictEqual(w.execute(appendSearchClause, savedSearch, invalid), undefined);
    strictEqual(
      w.execute(setSearchExpression, savedSearch, [{ type: "todo" }, { type: "not", clause: invalid }]),
      false,
    );
    deepStrictEqual(w.version(), version);
    const savedDate = w.readLiveSearch(savedSearch)!;
    deepStrictEqual(
      savedDate.matches.map((m) => m.node),
      [a],
    );
  } finally {
    w.close();
  }
});
