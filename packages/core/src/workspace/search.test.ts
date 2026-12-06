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
  publish,
  removeTag,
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
