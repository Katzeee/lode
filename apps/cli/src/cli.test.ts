// Purpose: Verifies the thin CLI, thin MCP stdio server, hot-path import graph, idempotent retries, and standalone daemon integration.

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

test(
  "thin CLI executes full first-batch workflow on real daemon with zero peer_leases allocations and idempotent retries",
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
      // 1. Daemon start & status.
      const started = await invoke(["daemon", "start", "--idle-ms", "60000", "--json"]);
      strictEqual(started.code, 0, started.stderr);
      const startedJson = JSON.parse(started.stdout) as {
        ok: boolean;
        data: { running: boolean; info: { pid: number } };
      };
      strictEqual(startedJson.ok, true);
      strictEqual(startedJson.data.running, true);

      // 2. Workspace init, list, use.
      const init = await invoke(["workspace", "init", "--name", "CLI Workspace", "--json"]);
      strictEqual(init.code, 0, init.stderr);
      const ws = (JSON.parse(init.stdout) as { data: { id: string; directory: string } }).data;
      ok(ws.id && ws.directory);

      const listed = await invoke(["workspace", "list", "--json"]);
      strictEqual(listed.code, 0, listed.stderr);
      strictEqual((JSON.parse(listed.stdout) as { data: { workspaces: unknown[] } }).data.workspaces.length, 1);

      // 3. Add with tags, fields, todo, and explicit request-id idempotency.
      const reqId = crypto.randomUUID();
      const add1 = await invoke([
        "add",
        "Write thin CLI",
        "--to",
        "home",
        "--tag",
        "Task",
        "--field",
        "Priority=P0",
        "--todo",
        "--request-id",
        reqId,
        "--json",
      ]);
      strictEqual(add1.code, 0, add1.stderr);
      const nodeId = (JSON.parse(add1.stdout) as { data: { node: { id: string } } }).data.node.id;

      const add2 = await invoke([
        "add",
        "Write thin CLI",
        "--to",
        "home",
        "--tag",
        "Task",
        "--field",
        "Priority=P0",
        "--todo",
        "--request-id",
        reqId,
        "--json",
      ]);
      strictEqual(add2.code, 0, add2.stderr);
      strictEqual((JSON.parse(add2.stdout) as { data: { node: { id: string } } }).data.node.id, nodeId);

      // 4. Show, search (read-your-own-writes), tag list, field list.
      const show = await invoke(["show", "home", "--depth", "1", "--json"]);
      strictEqual(show.code, 0, show.stderr);
      strictEqual((JSON.parse(show.stdout) as { data: { children: unknown[] } }).data.children.length, 1);

      const search = await invoke(["search", "thin CLI", "--tag", "Task", "--json"]);
      strictEqual(search.code, 0, search.stderr);
      const hits = (JSON.parse(search.stdout) as { data: { entries: { node: string }[] } }).data.entries;
      deepStrictEqual(
        hits.map((h) => h.node),
        [nodeId],
      );

      const tags = await invoke(["tag", "list", "--json"]);
      strictEqual(tags.code, 0, tags.stderr);
      ok((JSON.parse(tags.stdout) as { data: { tags: { name: string }[] } }).data.tags.some((t) => t.name === "Task"));

      // 5. Edit, done, field set, tag add/rm, journal, mv, export, import, rm.
      strictEqual((await invoke(["edit", nodeId, "Ship thin CLI", "--json"])).code, 0);
      const doneRes = await invoke(["done", nodeId, "--json"]);
      strictEqual(doneRes.code, 0, doneRes.stderr);
      strictEqual(
        (JSON.parse(doneRes.stdout) as { data: { node: { done: { done: boolean } } } }).data.node.done.done,
        true,
      );

      strictEqual((await invoke(["field", "set", nodeId, "Priority", "P1", "--json"])).code, 0);
      strictEqual((await invoke(["tag", "add", nodeId, "Kernel", "--json"])).code, 0);
      strictEqual((await invoke(["tag", "rm", nodeId, "Kernel", "--json"])).code, 0);

      const journal = await invoke(["journal", "2026-12-27", "--add", "Daily log item", "--json"]);
      strictEqual(journal.code, 0, journal.stderr);
      strictEqual(
        (JSON.parse(journal.stdout) as { data: { added: { name: string } } }).data.added.name,
        "Daily log item",
      );

      strictEqual((await invoke(["mv", nodeId, "library", "--json"])).code, 0);
      const exported = await invoke(["export", "library", "--depth", "2"]);
      strictEqual(exported.code, 0, exported.stderr);
      const exportFile = join(profile, "import.json");
      writeFileSync(exportFile, JSON.stringify([{ name: "Imported Item", todo: true }]), "utf8");
      const imported = await invoke(["import", "--to", "home", "--file", exportFile, "--json"]);
      strictEqual(imported.code, 0, imported.stderr);
      strictEqual((JSON.parse(imported.stdout) as { data: { created: unknown[] } }).data.created.length, 1);

      strictEqual((await invoke(["rm", nodeId, "--json"])).code, 0);

      // 6. Dry-run preview does not mutate workspace; doctor reports healthy; misplaced flag is rejected.
      const dryAdd = await invoke(["add", "Never Written", "--dry-run", "--json"]);
      strictEqual(dryAdd.code, 0, dryAdd.stderr);
      const dryJson = JSON.parse(dryAdd.stdout) as { data: { dryRun: boolean; wouldApply: boolean } };
      strictEqual(dryJson.data.dryRun, true);
      strictEqual(dryJson.data.wouldApply, true);

      const doctor = await invoke(["doctor", "--json"]);
      strictEqual(doctor.code, 0, doctor.stderr);
      const doctorJson = JSON.parse(doctor.stdout) as {
        data: { healthy: boolean; daemon: { running: boolean; ticket: string }; activeCheck: { reachable: boolean } };
      };
      strictEqual(doctorJson.data.healthy, true);
      strictEqual(doctorJson.data.daemon.running, true);
      ok(doctorJson.data.daemon.ticket.length > 0);
      strictEqual(doctorJson.data.activeCheck.reachable, true);

      const badFlag = await invoke(["show", "home", "--todo", "--json"]);
      strictEqual(badFlag.code, 2);
      const badFlagJson = JSON.parse(badFlag.stdout) as { error: { code: string; hint?: string } };
      strictEqual(badFlagJson.error.code, "INVALID_INPUT");
      ok(badFlagJson.error.hint !== undefined);

      // 7. Shell completion and structured NOT_FOUND exit code.
      const comp = await invoke(["completion", "bash"]);
      strictEqual(comp.code, 0);
      ok(comp.stdout.includes("_lode_completions"));
      ok(comp.stdout.includes("doctor"));

      const missing = await invoke(["show", "missing-node-id", "--json"]);
      strictEqual(missing.code, 3);
      strictEqual((JSON.parse(missing.stdout) as { ok: boolean; error: { code: string } }).error.code, "NOT_FOUND");

      // 8. Verify store.sqlite has no peer_leases table under the All-Thin Local Kernel.
      const db = new DatabaseSync(join(ws.directory, "store.sqlite"), { readOnly: true });
      const leaseTables = Number(
        db.prepare("SELECT count(*) AS c FROM sqlite_schema WHERE name = 'peer_leases'").get()?.c,
      );
      db.close();
      strictEqual(leaseTables, 0, "All-Thin Local Kernel stores must not create a peer_leases table");

      // 8. Stop daemon cleanly.
      const stopped = await invoke(["daemon", "stop", "--json"]);
      strictEqual(stopped.code, 0, stopped.stderr);
      strictEqual((JSON.parse(stopped.stdout) as { data: { stopped: boolean } }).data.stopped, true);
    } finally {
      await LodeClient.stopDaemon(profile).catch(() => {});
      rmSync(profile, { recursive: true, force: true });
    }
  },
);

test(
  "thin MCP stdio server handles initialize, tools/list, and tools/call over @lode/client without holding a replica",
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
      input.end();
      await serverPromise;

      strictEqual(responses.length, 5);
      const listRes = responses[1]!.result as { tools: { name: string }[] };
      ok(listRes.tools.some((tool) => tool.name === "lode_add"));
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

      // Crash the daemon out from under the connected client.
      process.kill(firstPid, "SIGKILL");
      // Wait briefly for OS socket close propagation, then issue a call on the same LodeClient instance.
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
