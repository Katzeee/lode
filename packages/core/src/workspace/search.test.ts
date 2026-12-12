// Purpose: Guards effective Supertag publication and index dependencies on owning ancestors.

import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  addJournalDefaultTag,
  convertToSupertag,
  create,
  createAndApplyTag,
  deleteOccurrence,
  editText,
  findOrCreateJournalPart,
  insertReference,
  isProjected,
  publish,
  removeTag,
  setAlias,
  tagFromText,
  Workspace,
} from "../index.ts";

test("a published day tag applies on creation and leaves the directory when its role is removed", () => {
  const workspace = Workspace.create(1n);
  try {
    const { home, supertag } = workspace.system;
    const tag = workspace.execute(create, home)!;
    workspace.execute(editText, tag, [{ insert: "day" }]);
    ok(workspace.execute(convertToSupertag, [tag], home));
    deepStrictEqual(workspace.readPublishedSupertags(), []);
    ok(workspace.execute(publish, tag));
    const template = workspace.execute(create, tag)!;
    workspace.execute(editText, template, [{ insert: "Daily plan" }]);
    ok(workspace.execute(addJournalDefaultTag, "day", tag));
    const day = workspace.execute(findOrCreateJournalPart, "2026-12-06");
    deepStrictEqual(
      workspace.readPublishedSupertags().map(({ node }) => node),
      [tag],
    );
    deepStrictEqual(
      workspace.readNodeHeader(day).tags.map(({ node }) => node),
      [tag],
    );
    deepStrictEqual(workspace.readOutline(day).rows[0]?.name, [{ text: "Daily plan" }]);
    ok(workspace.execute(removeTag, [tag], supertag));
    equal(workspace.readSearchIndexRecord(tag).entry?.isSupertag, false);
    deepStrictEqual(workspace.readPublishedSupertags(), []);
    ok(workspace.undo());
    deepStrictEqual(
      workspace.readPublishedSupertags().map(({ node }) => node),
      [tag],
    );
  } finally {
    workspace.close();
  }
});

test("index reads track the ancestor's ownership without depending on its unrelated child list", () => {
  const workspace = Workspace.create(1n);
  try {
    const { home } = workspace.system;
    const parent = workspace.execute(create, home)!;
    const child = workspace.execute(create, parent)!;
    const dependencies = workspace.readSearchIndexRecord(child).dependencies;
    const before = workspace.version();
    workspace.execute(create, parent);
    const insert = workspace.changedSearchIndexNodes(before)?.get(parent);
    ok(insert);
    ok(insert.has("children"));
    equal(
      [...insert].some((channel) => dependencies.get(parent)?.has(channel)),
      false,
    );
    const withSibling = workspace.version();
    workspace.execute(deleteOccurrence, { parent: home, node: parent });
    const trash = workspace.changedSearchIndexNodes(withSibling);
    ok(trash?.get(parent)?.has("owner") && dependencies.get(parent)?.has("owner"));
    equal(workspace.readSearchIndexRecord(child).entry, undefined);
  } finally {
    workspace.close();
  }
});

test("a tag choice is rechecked before consuming the typed text", () => {
  const workspace = Workspace.create(1n);
  try {
    const { home, supertag } = workspace.system;
    const other = workspace.execute(create, home)!;
    const tag = workspace.execute(createAndApplyTag, [other], "Topic")!;
    const host = workspace.execute(create, home)!;
    workspace.execute(editText, host, [{ insert: "#Topic" }]);
    equal(workspace.canTagFromText(host, tag), true);
    equal(workspace.canTagFromText(tag, tag), false);
    equal(workspace.canTagFromText(other, tag), false);
    ok(workspace.execute(removeTag, [tag], supertag));
    const version = workspace.version();
    equal(workspace.execute(tagFromText, { host, start: 0, end: 6 }, tag), undefined);
    deepStrictEqual(workspace.version(), version);
    deepStrictEqual(workspace.readNodeHeader(host).name, [{ text: "#Topic" }]);
  } finally {
    workspace.close();
  }
});

test("a remote removal of a template projection invalidates tag candidates and confirmation", () => {
  const workspace = Workspace.create(1n);
  const { home } = workspace.system;
  const instance = workspace.execute(create, home)!;
  const template = workspace.execute(createAndApplyTag, [instance], "Template")!;
  const branch = workspace.execute(create, template)!;
  workspace.execute(editText, branch, [{ insert: "Group" }]);
  const source = workspace.execute(create, branch)!;
  workspace.execute(editText, source, [{ insert: "#Pick" }]);
  const other = workspace.execute(create, home)!;
  const pick = workspace.execute(createAndApplyTag, [other], "Pick")!;
  const projectedBranch = workspace.readOutline(instance).rows[0]!.node;
  const projected = workspace.readOutline(projectedBranch).rows[0]!.node;
  ok(isProjected(projected));
  equal(workspace.canTagFromText(projected), true);
  equal(workspace.canTagFromText(projected, pick), true);
  let hostResolutions = 0;
  const requestHost = {
    ...projected,
    get instance() {
      hostResolutions++;
      return projected.instance;
    },
  };
  const matches = [pick, template].map((node) => workspace.readSearchIndexRecord(node).entry!);
  deepStrictEqual(workspace.readTextTagSuggestions(requestHost, matches, 2), { entries: matches, canCreate: true });
  equal(hostResolutions, 1);
  const before = workspace.version();
  const remote = Workspace.open(workspace.snapshot(), 2n);
  try {
    ok(remote.execute(removeTag, [instance], template));
    workspace.importUpdates(remote.exportUpdates(before));
    deepStrictEqual(workspace.readOutline(instance).rows, []);
    const removed = workspace.version();
    const range = { host: projected, start: 0, end: 5 };
    equal(workspace.canTagFromText(projected), false);
    equal(workspace.canTagFromText(projected, pick), false);
    equal(workspace.execute(tagFromText, range, pick), undefined);
    equal(workspace.execute(tagFromText, range, { create: "Another" }), undefined);
    deepStrictEqual(workspace.version(), removed);
    deepStrictEqual(workspace.readOutline(instance).rows, []);
  } finally {
    remote.close();
    workspace.close();
  }
});

test("Library is navigable with indexed children, while Library itself and associatedData alias holders stay out of search index", () => {
  const workspace = Workspace.create(1n);
  try {
    const { home, library } = workspace.system;
    equal(workspace.canNavigateTo(library), true);
    equal(workspace.readNodeHeader(library).canEditName, false);
    equal(workspace.readSearchIndexRecord(library).entry, undefined);

    const item = workspace.execute(create, library)!;
    workspace.execute(editText, item, [{ insert: "Library Concept" }]);
    equal(workspace.canNavigateTo(item), true);
    deepStrictEqual(workspace.readSearchIndexRecord(item).entry, {
      node: item,
      name: "Library Concept",
      tags: [],
      isSupertag: false,
    });

    const host = workspace.execute(create, home)!;
    workspace.execute(insertReference, { workspace: workspace.id, node: item }, { kind: "insert", parent: host });
    ok(workspace.execute(setAlias, host, item, "Custom Alias"));
    const holders = [...workspace.searchIndexNodes()].filter(
      (id) => workspace.readNodeHeader(id).kind === "associatedData",
    );
    equal(holders.length, 1);
    equal(workspace.canNavigateTo(holders[0]!), false);
    equal(workspace.readSearchIndexRecord(holders[0]!).entry, undefined);
  } finally {
    workspace.close();
  }
});
