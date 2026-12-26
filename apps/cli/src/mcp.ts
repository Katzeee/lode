// Purpose: Exposes Lode workspace operations over MCP JSON-RPC 2.0 stdio using @lode/client without holding a replica.

import { createInterface } from "node:readline";
import { LodeAppError, LodeClient } from "@lode/client";
import { MCP_TOOLS, MCP_TOOL_BY_NAME } from "./mcp-tools.ts";

export type McpServerOptions = Readonly<{
  profile?: string;
  workspace?: string;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
}>;

type JsonRpcRequest = Readonly<{
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}>;

const PROTOCOL_VERSION = "2024-11-05";

export async function runMcpServer(options: McpServerOptions = {}): Promise<void> {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const write = (payload: unknown) => {
    output.write(`${JSON.stringify(payload)}\n`);
  };
  let client: LodeClient | undefined;
  const getClient = async (): Promise<LodeClient> => {
    client ??= await LodeClient.connect({ profile: options.profile, defaultOrigin: "automation" });
    return client;
  };

  const handleRequest = async (req: JsonRpcRequest): Promise<void> => {
    if (req.method === "notifications/initialized" || req.id === undefined) {
      return;
    }
    const { id } = req;
    try {
      switch (req.method) {
        case "initialize":
          write({
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion: PROTOCOL_VERSION,
              capabilities: { tools: {} },
              serverInfo: { name: "lode-mcp", version: "0.1.0" },
            },
          });
          return;
        case "ping":
          write({ jsonrpc: "2.0", id, result: {} });
          return;
        case "tools/list":
          write({
            jsonrpc: "2.0",
            id,
            result: {
              tools: MCP_TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
            },
          });
          return;
        case "tools/call": {
          const toolName = typeof req.params?.name === "string" ? req.params.name : "";
          const rawArgs = (req.params?.arguments ?? {}) as Record<string, unknown>;
          const tool = MCP_TOOL_BY_NAME.get(toolName);
          if (tool === undefined) {
            throw new LodeAppError("NOT_FOUND", `Unknown MCP tool: ${toolName}`);
          }
          const sdk = await getClient();
          let data: unknown;
          if (tool.name === "lode_workspace_list") {
            data = { workspaces: await sdk.listWorkspaces() };
          } else {
            const { workspace: wsArg, requestId, ...rest } = rawArgs;
            const ws = await sdk.resolveWorkspace(typeof wsArg === "string" ? wsArg : options.workspace);
            const method = tool.method!;
            const callMethod = sdk.call.bind(sdk) as (
              workspace: typeof ws.id,
              methodName: typeof method,
              params: Record<string, unknown>,
              callOptions: { origin: "automation"; requestId?: string },
            ) => Promise<{ data: unknown }>;
            const result = await callMethod(ws.id, method, rest, {
              origin: "automation",
              ...(typeof requestId === "string" ? { requestId } : {}),
            });
            data = result.data;
          }
          write({
            jsonrpc: "2.0",
            id,
            result: { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], isError: false },
          });
          return;
        }
        default:
          write({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${req.method}` } });
      }
    } catch (error) {
      if (req.method === "tools/call") {
        const payload =
          error instanceof LodeAppError
            ? error.toPayload()
            : { code: "INTERNAL", message: error instanceof Error ? error.message : String(error) };
        write({
          jsonrpc: "2.0",
          id,
          result: { content: [{ type: "text", text: JSON.stringify(payload) }], isError: true },
        });
        return;
      }
      write({
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message: error instanceof Error ? error.message : String(error) },
      });
    }
  };

  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      const trimmed = line.trim();
      if (trimmed === "") {
        continue;
      }
      let parsed: JsonRpcRequest;
      try {
        parsed = JSON.parse(trimmed) as JsonRpcRequest;
      } catch {
        write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
        continue;
      }
      await handleRequest(parsed);
    }
  } finally {
    client?.close();
  }
}
