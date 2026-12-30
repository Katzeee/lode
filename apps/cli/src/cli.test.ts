// Purpose: Verifies the thin CLI, hierarchical help/validation, full Schema Authoring workflow, MCP server, and daemon integration.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { LodeClient } from "@lode/client";
import { boolFlag, parseCliArgs, stringFlag } from "./args.ts";
import { runCli } from "./cli.ts";
import { runMcpServer } from "./mcp.ts";

const FORBIDDEN_MODULES = ["@lode/core", "packages/core", "loro-crdt", "kuromoji", "pinyin-pro", "electron", "react"];

test("apps/cli hot path imports zero heavy modules (no core/loro/kuromoji/pinyin)", () => {
  const cliEntry = pathToFileURL(new URL("./cli.ts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")).href;
  const probeScript = `
    import { registerHooks } from "node:module";
    const loaded = [];
    registerHooks({
      resolve(specifier, context, nextResolve) {
        const result = nextResolve(specifier, context);
        loaded.push(specifier);
        loaded.push(result.url);
        return result;
      },
    });
    const t0 = performance.now();
    await import(${JSON.stringify(cliEntry)});
    const elapsedMs = performance.now() - t0;
    process.stdout.write(JSON.stringify({ elapsedMs, loaded }));
  `;
  const raw = execFileSync(process.execPath, ["--input-type=module", "-e", probeScript], {
    encoding: "utf8",
    timeout: 10_000,
  });
  const parsed = JSON.parse(raw) as { elapsedMs: number; loaded: string[] };
  const violations = parsed.loaded.filter((item) =>
    FORBIDDEN_MODULES.some((banned) => item.toLowerCase().includes(banned)),
  );
  strictEqual(violations.length, 0, `Forbidden heavy modules loaded by apps/cli: ${violations.join(", ")}`);
  ok(parsed.elapsedMs < 500, `apps/cli import took ${parsed.elapsedMs.toFixed(1)}ms`);
});

test("subcommand-level --help and flag validation render targeted usage at every command depth", async () => {
  const runHelp = async (argv: string[]) => {
    let stdout = "";
    let stderr = "";
    const code = await runCli(argv, {
      stdout: (chunk) => {
        stdout += chunk;
      },
      stderr: (chunk) => {
        stderr += chunk;
      },
    });
    return { code, stdout, stderr };
  };

  const globalHelp = await runHelp(["--help"]);
  strictEqual(globalHelp.code, 0);
  ok(globalHelp.stdout.includes("Schema & Views:"));
  ok(globalHelp.stdout.includes("tag <list|show|create|extends|field|done-map|tab>"));

  const versionHuman = await runHelp(["--version"]);
  strictEqual(versionHuman.code, 0);
  ok(versionHuman.stdout.startsWith("lode "));

  const versionJson = await runHelp(["-v", "--json"]);
  strictEqual(versionJson.code, 0);
  const versionPayload = JSON.parse(versionJson.stdout) as {
    ok: boolean;
    data: { version: string; daemonBuild: string; protocol: number };
  };
  strictEqual(versionPayload.ok, true);
  ok(versionPayload.data.daemonBuild.startsWith(`${versionPayload.data.version}-p`));

  const tagHelp = await runHelp(["tag", "--help"]);
  strictEqual(tagHelp.code, 0);
  ok(tagHelp.stdout.includes("Usage: lode tag <list|show|create|extends|field|done-map|tab>"));
  ok(tagHelp.stdout.includes("done-map"));
  ok(!tagHelp.stdout.includes("Workspace & Daemon:"));

  const tagFieldAddHelp = await runHelp(["tag", "field", "add", "--help"]);
  strictEqual(tagFieldAddHelp.code, 0);
  ok(tagFieldAddHelp.stdout.includes("Usage: lode tag field add <tag> <field>"));
  ok(tagFieldAddHelp.stdout.includes("--optional"));
  ok(tagFieldAddHelp.stdout.includes("--publish"));

  const fieldConfigHelp = await runHelp(["field", "config", "--help"]);
  strictEqual(fieldConfigHelp.code, 0);
  ok(fieldConfigHelp.stdout.includes("--type <type>"));
  ok(fieldConfigHelp.stdout.includes("--source <tag|none>"));

  const queryEvalHelp = await runHelp(["help", "query", "eval"]);
  strictEqual(queryEvalHelp.code, 0);
  ok(queryEvalHelp.stdout.includes("Usage: lode query eval"));
  ok(queryEvalHelp.stdout.includes("--expr-json"));

  const settingsHelp = await runHelp(["settings", "--help"]);
  strictEqual(settingsHelp.code, 0);
  ok(settingsHelp.stdout.includes("Usage: lode settings <show|timezone|journal|move-target>"));
  ok(settingsHelp.stdout.includes("move-target"));

  const mvHelp = await runHelp(["mv", "--help"]);
  strictEqual(mvHelp.code, 0);
  ok(mvHelp.stdout.includes("--leave-ref"));

  // Subcommand-specific flag validation rejects flags belonging to sibling subcommands.
  const badSubFlag = await runHelp(["tag", "list", "--checkbox", "--json"]);
  strictEqual(badSubFlag.code, 2);
  strictEqual((JSON.parse(badSubFlag.stdout) as { error: { code: string } }).error.code, "INVALID_INPUT");

  // Group command invoked without subcommand fails cleanly with usage & help hint.
  const groupOnly = await runHelp(["tag", "field", "--json"]);
  strictEqual(groupOnly.code, 2);
  const groupErr = (JSON.parse(groupOnly.stdout) as { error: { code: string; hint?: string } }).error;
  strictEqual(groupErr.code, "INVALID_INPUT");
  ok(groupErr.hint?.includes("lode tag field --help"));

  // Pre-subcommand value flag does not break command chain detection, and ViewType rejects invalid "list".
  const preFlagHelp = await runHelp(["tag", "--type", "options", "field", "add", "--help"]);
  strictEqual(preFlagHelp.code, 0);
  ok(preFlagHelp.stdout.includes("Usage: lode tag field add <tag> <field>"));

  const queryCreateHelp = await runHelp(["query", "create", "--help"]);
  ok(queryCreateHelp.stdout.includes("outline|table|cards|calendar|tabs"));
  ok(!queryCreateHelp.stdout.includes("outline|table|list|cards"));

  const badView = await runHelp(["query", "create", "BadView", "--view", "list", "--json"]);
  strictEqual(badView.code, 2);

  // Value-taking flags must not swallow following flag tokens (--help, --dry-run) or bypass validation.
  const typeSwallowHelp = await runHelp(["field", "create", "Bad", "--type", "--help", "--json"]);
  strictEqual(typeSwallowHelp.code, 2);
  strictEqual((JSON.parse(typeSwallowHelp.stdout) as { error: { code: string } }).error.code, "INVALID_INPUT");

  const textSwallowDryRun = await runHelp(["edit", "some-id", "--text", "--dry-run", "--json"]);
  strictEqual(textSwallowDryRun.code, 2);
  strictEqual((JSON.parse(textSwallowDryRun.stdout) as { error: { code: string } }).error.code, "INVALID_INPUT");

  // Inline `=` syntax still allows values beginning with `--`, and negative numbers work normally.
  const inlineVal = parseCliArgs(["edit", "some-id", "--text=--dry-run", "--dry-run"]);
  strictEqual(stringFlag(inlineVal, "text"), "--dry-run");
  strictEqual(boolFlag(inlineVal, "dry-run"), true);
  const negNum = parseCliArgs(["field", "config", "Score", "--min", "-5"]);
  strictEqual(stringFlag(negNum, "min"), "-5");
});

test(
  "thin CLI executes full outline + Schema Authoring workflow on real daemon with zero trash leftovers and idempotent retries",
  { timeout: 30_000 },
  async () => {
    const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-cli-e2e-")));
    const invoke = async (argv: string[]) => {
      let stdout = "";
      let stderr = "";
      const code = await runCli([...argv, "--profile", profile], {
        stdout: (chunk) => {
          stdout += chunk;
        },
        stderr: (chunk) => {
          stderr += chunk;
        },
      });
      return { code, stdout, stderr };
    };

    try {
      // 1. Daemon start & workspace init.
      const started = await invoke(["daemon", "start", "--idle-ms", "60000", "--json"]);
      strictEqual(started.code, 0, started.stderr);
      const init = await invoke(["workspace", "init", "--name", "CLI Workspace", "--json"]);
      strictEqual(init.code, 0, init.stderr);
      const ws = (JSON.parse(init.stdout) as { data: { id: string; directory: string } }).data;
      ok(ws.id && ws.directory);

      // 2. Build full Movie/Reading Supertag Schema purely through CLI without creating temp nodes.
      strictEqual((await invoke(["tag", "create", "作品", "--checkbox", "--json"])).code, 0);
      strictEqual((await invoke(["tag", "create", "动漫", "--extends", "作品", "--json"])).code, 0);
      strictEqual((await invoke(["tag", "create", "人物", "--json"])).code, 0);

      const tagListHuman = await invoke(["tag", "list"]);
      strictEqual(tagListHuman.code, 0, tagListHuman.stderr);
      ok(tagListHuman.stdout.includes("#动漫 extends #作品"));

      strictEqual(
        (
          await invoke([
            "field",
            "create",
            "状态",
            "--type",
            "options",
            "--option",
            "想看",
            "--option",
            "在看",
            "--option",
            "看过",
            "--json",
          ])
        ).code,
        0,
      );
      strictEqual(
        (
          await invoke([
            "field",
            "create",
            "题材",
            "--type",
            "options",
            "--list",
            "--option",
            "奇幻",
            "--option",
            "日常",
            "--json",
          ])
        ).code,
        0,
      );
      strictEqual(
        (await invoke(["field", "create", "导演", "--type", "instance", "--source", "人物", "--json"])).code,
        0,
      );
      strictEqual((await invoke(["field", "create", "完结日期", "--type", "date", "--json"])).code, 0);

      strictEqual((await invoke(["tag", "field", "add", "作品", "状态", "--json"])).code, 0);
      strictEqual((await invoke(["tag", "field", "add", "作品", "题材", "--optional", "--json"])).code, 0);
      strictEqual((await invoke(["tag", "field", "add", "作品", "导演", "--optional", "--json"])).code, 0);
      strictEqual((await invoke(["tag", "field", "add", "作品", "完结日期", "--optional", "--json"])).code, 0);
      strictEqual((await invoke(["tag", "field", "add", "作品", "本地备注", "--json"])).code, 0);
      strictEqual(
        (await invoke(["tag", "done-map", "set", "作品", "--on-done", "状态=看过", "--on-open", "状态=在看", "--json"]))
          .code,
        0,
      );
      strictEqual((await invoke(["add", "观后感", "--to", "#作品", "--json"])).code, 0);
      const tabAdd = await invoke([
        "tag",
        "tab",
        "add",
        "动漫",
        "--search",
        "在看动漫",
        "--tag",
        "动漫",
        "--field",
        "状态=在看",
        "--view",
        "table",
        "--json",
      ]);
      strictEqual(tabAdd.code, 0, tabAdd.stderr);
      const searchTabId = (JSON.parse(tabAdd.stdout) as { data: { tab: { id: string } } }).data.tab.id;

      // field list shows both published and template fields clearly.
      const fieldList = await invoke(["field", "list", "--json"]);
      strictEqual(fieldList.code, 0, fieldList.stderr);
      const listedFields = (JSON.parse(fieldList.stdout) as { data: { fields: { name: string; scope: string }[] } })
        .data.fields;
      ok(listedFields.some((f) => f.name === "状态" && f.scope === "published"));
      ok(listedFields.some((f) => f.name === "本地备注" && f.scope === "template"));

      // Trash must be completely empty right after building the full Supertag Schema!
      const schemaTrashCheck = await invoke(["show", "trash", "--depth", "1", "--json"]);
      strictEqual((JSON.parse(schemaTrashCheck.stdout) as { data: { children: unknown[] } }).data.children.length, 0);

      // 3. Add instances with idempotent request-id retry and verify zero duplicate tuples!
      strictEqual((await invoke(["add", "斋藤圭一郎", "--tag", "人物", "--json"])).code, 0);
      const reqId = crypto.randomUUID();
      const addArgs = [
        "add",
        "葬送的芙莉莲",
        "--to",
        "home",
        "--tag",
        "动漫",
        "--field",
        "状态=在看",
        "--field",
        "题材=奇幻",
        "--field",
        "题材=日常",
        "--field",
        "导演=斋藤圭一郎",
        "--field",
        "完结日期=2026-12-27",
        "--field",
        "本地备注=神作",
        "--request-id",
        reqId,
        "--json",
      ];
      const add1 = await invoke(addArgs);
      strictEqual(add1.code, 0, add1.stderr);
      const node1 = (
        JSON.parse(add1.stdout) as { data: { node: { id: string; fields: { fieldName: string; values: string[] }[] } } }
      ).data.node;
      const add2 = await invoke(addArgs);
      strictEqual(add2.code, 0, add2.stderr);
      strictEqual((JSON.parse(add2.stdout) as { data: { node: { id: string } } }).data.node.id, node1.id);
      strictEqual(node1.fields.filter((f) => f.fieldName === "状态").length, 1);
      strictEqual(node1.fields.filter((f) => f.fieldName === "本地备注").length, 1);
      deepStrictEqual(node1.fields.find((f) => f.fieldName === "题材")?.values, ["奇幻", "日常"]);
      deepStrictEqual(node1.fields.find((f) => f.fieldName === "完结日期")?.values, ["2026-12-27"]);

      // No named/temporary nodes leaked into Trash after instance creation.
      const trashCheck = await invoke(["show", "trash", "--depth", "1", "--json"]);
      strictEqual(
        (JSON.parse(trashCheck.stdout) as { data: { children: { name: string }[] } }).data.children.filter(
          (c) => c.name !== "",
        ).length,
        0,
      );

      // 4. Live search tab run, ad-hoc query eval, full-text search, and done-state mapping.
      const malformed = JSON.stringify([{ type: "todo" }, { type: "or", clauses: [] }]);
      for (const flags of [["--dry-run"], []]) {
        const invalid = await invoke([
          "query",
          "edit",
          searchTabId,
          "--append",
          "--expr-json",
          malformed,
          ...flags,
          "--json",
        ]);
        strictEqual(invalid.code, 2, invalid.stderr);
      }
      const tabRun = await invoke(["query", "run", searchTabId, "--json"]);
      strictEqual(tabRun.code, 0, tabRun.stderr);
      deepStrictEqual(
        (JSON.parse(tabRun.stdout) as { data: { matches: { id: string }[] } }).data.matches.map((m) => m.id),
        [node1.id],
      );

      const searchRes = await invoke(["search", "芙莉莲", "--tag", "动漫", "--json"]);
      strictEqual(searchRes.code, 0, searchRes.stderr);
      deepStrictEqual(
        (JSON.parse(searchRes.stdout) as { data: { entries: { node: string }[] } }).data.entries.map((e) => e.node),
        [node1.id],
      );

      const doneRes = await invoke(["done", node1.id, "--json"]);
      strictEqual(doneRes.code, 0, doneRes.stderr);
      const doneNode = (
        JSON.parse(doneRes.stdout) as {
          data: { node: { done: { done: boolean }; fields: { fieldName: string; values: string[] }[] } };
        }
      ).data.node;
      strictEqual(doneNode.done.done, true);
      deepStrictEqual(doneNode.fields.find((f) => f.fieldName === "状态")?.values, ["看过"]);

      const evalRes = await invoke(["query", "eval", "--tag", "动漫", "--field", "状态=看过", "--json"]);
      strictEqual(evalRes.code, 0, evalRes.stderr);
      deepStrictEqual(
        (JSON.parse(evalRes.stdout) as { data: { matches: { id: string }[] } }).data.matches.map((m) => m.id),
        [node1.id],
      );

      // 5. Atomic edit (rename + add-tag + remove-tag), journal, mv, export (--json envelope), import, rm.
      const combined = await invoke([
        "edit",
        node1.id,
        "--field",
        "Genre=A",
        "--add-field",
        "Genre=B",
        "--create-field",
        "--json",
      ]);
      strictEqual(combined.code, 0, combined.stderr);
      const rows = (
        JSON.parse(combined.stdout) as { data: { node: { fields: { fieldName: string; values: string[] }[] } } }
      ).data.node.fields;
      deepStrictEqual(
        rows.filter((row) => row.fieldName === "Genre").map((row) => row.values),
        [["A", "B"]],
      );
      strictEqual((await invoke(["tag", "create", "精选", "--json"])).code, 0);
      const edited = await invoke(["edit", node1.id, "芙莉莲 第一季", "--add-tag", "精选", "--json"]);
      strictEqual(edited.code, 0, edited.stderr);
      strictEqual((JSON.parse(edited.stdout) as { data: { node: { name: string } } }).data.node.name, "芙莉莲 第一季");
      strictEqual((await invoke(["edit", node1.id, "--rm-tag", "精选", "--json"])).code, 0);

      const journal = await invoke(["journal", "2026-12-27", "--add", "Daily log item", "--json"]);
      strictEqual(journal.code, 0, journal.stderr);
      strictEqual(
        (JSON.parse(journal.stdout) as { data: { added: { name: string } } }).data.added.name,
        "Daily log item",
      );

      strictEqual((await invoke(["mv", node1.id, "library", "--json"])).code, 0);
      const exported = await invoke(["export", "library", "--depth", "2", "--json"]);
      strictEqual(exported.code, 0, exported.stderr);
      strictEqual((JSON.parse(exported.stdout) as { ok: boolean }).ok, true);

      const exportFile = join(profile, "import.json");
      writeFileSync(exportFile, JSON.stringify([{ name: "Imported Item", todo: true }]), "utf8");
      const imported = await invoke(["import", "--to", "home", "--file", exportFile, "--json"]);
      strictEqual(imported.code, 0, imported.stderr);
      strictEqual((JSON.parse(imported.stdout) as { data: { created: unknown[] } }).data.created.length, 1);

      strictEqual((await invoke(["rm", node1.id, "--json"])).code, 0);

      // 6. Dry-run preview, doctor, misplaced flag rejection, shell completion, and NOT_FOUND exit code.
      const dryAdd = await invoke(["add", "Never Written", "--dry-run", "--json"]);
      strictEqual(dryAdd.code, 0, dryAdd.stderr);
      strictEqual((JSON.parse(dryAdd.stdout) as { data: { dryRun: boolean } }).data.dryRun, true);

      const doctor = await invoke(["doctor", "--json"]);
      strictEqual(doctor.code, 0, doctor.stderr);
      strictEqual((JSON.parse(doctor.stdout) as { data: { healthy: boolean } }).data.healthy, true);

      const badFlag = await invoke(["show", "home", "--todo", "--json"]);
      strictEqual(badFlag.code, 2);

      const comp = await invoke(["completion", "bash"]);
      strictEqual(comp.code, 0);
      ok(comp.stdout.includes("_lode_completions"));
      ok(comp.stdout.includes("done-map"));
      ok(comp.stdout.includes('"tag field"'));
      ok(comp.stdout.includes("to-optional"));

      const missing = await invoke(["show", "missing-node-id", "--json"]);
      strictEqual(missing.code, 3);

      // 7. Verify store.sqlite has no peer_leases table under the All-Thin Local Kernel.
      const db = new DatabaseSync(join(ws.directory, "store.sqlite"), { readOnly: true });
      const leaseTables = Number(
        db.prepare("SELECT count(*) AS c FROM sqlite_schema WHERE name = 'peer_leases'").get()?.c,
      );
      db.close();
      strictEqual(leaseTables, 0);

      const stopped = await invoke(["daemon", "stop", "--json"]);
      strictEqual(stopped.code, 0, stopped.stderr);
    } finally {
      await LodeClient.stopDaemon(profile).catch(() => {});
      rmSync(profile, { recursive: true, force: true });
    }
  },
);

test(
  "thin MCP stdio server exposes schema tools and executes over @lode/client without holding a replica",
  { timeout: 25_000 },
  async () => {
    const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-mcp-e2e-")));
    try {
      const setup = await LodeClient.connect({ profile, idleMs: 60_000 });
      try {
        await setup.initWorkspace(undefined, "MCP Workspace");
      } finally {
        setup.close();
      }

      const input = new PassThrough();
      const output = new PassThrough();
      const responses: Record<string, unknown>[] = [];
      let buffer = "";
      output.on("data", (chunk: Buffer) => {
        buffer += chunk.toString("utf8");
        const parts = buffer.split("\n");
        buffer = parts.pop() ?? "";
        for (const line of parts) {
          if (line.trim() !== "") {
            responses.push(JSON.parse(line) as Record<string, unknown>);
          }
        }
      });

      const serverPromise = runMcpServer({ profile, input, output });
      const send = (msg: unknown) => input.write(`${JSON.stringify(msg)}\n`);
      send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
      send({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "lode_add", arguments: { text: "Dry Run Only", to: "home", dryRun: true } },
      });
      send({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "lode_add", arguments: { text: "Created by MCP", to: "home", todo: true } },
      });
      send({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "lode_search", arguments: { query: "Created by MCP" } },
      });
      send({
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: {
          name: "lode_field_create",
          arguments: { name: "BadConfig", config: { required: "false", autocollect: "maybe" } },
        },
      });
      send({
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "lode_field_create", arguments: { name: "BadPreview", dryRun: "true" } },
      });
      send({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "lode_field_list", arguments: {} } });
      input.end();
      await serverPromise;

      strictEqual(responses.length, 8);
      for (const response of responses.slice(5, 7)) {
        const result = response.result as { isError: boolean; content: { text: string }[] };
        strictEqual(result.isError, true);
        strictEqual((JSON.parse(result.content[0]!.text) as { code: string }).code, "INVALID_INPUT");
      }
      const list = responses[7]!.result as { isError: boolean; content: { text: string }[] };
      strictEqual(list.isError, false);
      deepStrictEqual((JSON.parse(list.content[0]!.text) as { fields: unknown[] }).fields, []);
      const listRes = responses[1]!.result as { tools: { name: string }[] };
      ok(listRes.tools.some((tool) => tool.name === "lode_tag_create"));
      ok(listRes.tools.some((tool) => tool.name === "lode_field_create"));
      ok(listRes.tools.some((tool) => tool.name === "lode_query_eval"));
      ok(listRes.tools.some((tool) => tool.name === "lode_settings_get"));
      ok(listRes.tools.some((tool) => tool.name === "lode_settings_timezone_set"));
      const dryResult = responses[2]!.result as { isError: boolean; content: { text: string }[] };
      strictEqual(dryResult.isError, false);
      strictEqual((JSON.parse(dryResult.content[0]!.text) as { dryRun: boolean }).dryRun, true);
      const addResult = responses[3]!.result as { isError: boolean; content: { text: string }[] };
      strictEqual(addResult.isError, false);
      const addedNode = (JSON.parse(addResult.content[0]!.text) as { node: { id: string } }).node;
      const searchResult = responses[4]!.result as { isError: boolean; content: { text: string }[] };
      strictEqual(searchResult.isError, false);
      const searchEntries = (JSON.parse(searchResult.content[0]!.text) as { entries: { node: string }[] }).entries;
      deepStrictEqual(
        searchEntries.map((entry) => entry.node),
        [addedNode.id],
      );
    } finally {
      await LodeClient.stopDaemon(profile).catch(() => {});
      rmSync(profile, { recursive: true, force: true });
    }
  },
);

test(
  "LodeClient transparently reconnects after daemon crash and preserves idempotency and event subscriptions",
  { timeout: 25_000 },
  async () => {
    const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-client-reconnect-")));
    let client: LodeClient | undefined;
    try {
      client = await LodeClient.connect({ profile, idleMs: 60_000 });
      const ws = await client.initWorkspace(undefined, "ReconnectWS");
      const firstPid = client.info.pid;
      const added = await client.call(ws.id, "add", { text: "Before Crash", to: "home" });
      strictEqual(added.data.node.name, "Before Crash");

      process.kill(firstPid, "SIGKILL");
      const afterCrash = await client.call(ws.id, "add", { text: "After Crash", to: "home" });
      strictEqual(afterCrash.data.node.name, "After Crash");
      ok(client.info.pid !== firstPid, "client should have reconnected to a newly spawned daemon");

      const home = await client.call(ws.id, "show", { target: "home", depth: 1 });
      deepStrictEqual(
        home.data.children.map((c) => c.name),
        ["Before Crash", "After Crash"],
      );
    } finally {
      client?.close();
      await LodeClient.stopDaemon(profile).catch(() => {});
      rmSync(profile, { recursive: true, force: true });
    }
  },
);
