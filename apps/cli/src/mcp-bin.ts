#!/usr/bin/env node
// Purpose: Thin executable entrypoint for the `lode-mcp` stdio server backed by @lode/client.

import { parseArgs } from "node:util";
import { runMcpServer } from "./mcp.ts";

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    profile: { type: "string" },
    workspace: { type: "string" },
  },
});

await runMcpServer({
  profile: values.profile,
  workspace: values.workspace,
});
