// Purpose: Exposes Lode workspace operations over MCP JSON-RPC 2.0 stdio auto-derived from the App operation registry.

import { createInterface } from "node:readline";
import {
  APP_METHODS,
  getAppOperation,
  LodeAppError,
  LodeClient,
  type AppMethod,
  type AppOperationSpec,
} from "@lode/client";

export type McpServerOptions = Readonly<{
  profile?: string;
  workspace?: string;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
}>;

type McpToolSpec = Readonly<{
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  method?: AppMethod;
}>;

type JsonRpcRequest = Readonly<{
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}>;

const PROTOCOL_VERSION = "2024-11-05";

/** Derives all App API MCP tools directly from APP_OPERATIONS alongside the workspace list tool. */
export const MCP_TOOLS: readonly McpToolSpec[] = [
  {
    name: "lode_workspace_list",
    description: "List mounted Lode workspaces in the active profile.",
    inputSchema: { type: "object", properties: {} },
  },
  ...APP_METHODS.map((method) => getAppOperation(method))
    .filter((op): op is AppOperationSpec & { mcpName: string } => op.mcpName !== undefined)
    .map((op) => ({
      name: op.mcpName,
      description: op.description,
      method: op.method,
      inputSchema: {
        type: "object",
        properties: {
          workspace: { type: "string" },
          ...(op.mutating ? { dryRun: { type: "boolean" } } : {}),
          ...op.paramsSchema.properties,
        },
        ...(op.paramsSchema.required !== undefined ? { required: op.paramsSchema.required } : {}),
      },
    })),
];

const MCP_TOOL_BY_NAME = new Map(MCP_TOOLS.map((tool) => [tool.name, tool]));

export async function runMcpServer(options: McpServerOptions = {}): Promise<void> {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const write = (payload: unknown) => {
    output.write(`${JSON.stringify(payload)}\n`);
  };
  let client: LodeClient | undefined;
  const getClient = async (): Promise<LodeClient> => {
    client ??= await LodeClient.connect({ profile: options.profile });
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
          if (rawArgs.dryRun !== undefined && typeof rawArgs.dryRun !== "boolean") {
            throw new LodeAppError("INVALID_INPUT", "dryRun must be a boolean");
          }
          const sdk = await getClient();
          let data: unknown;
          if (tool.name === "lode_workspace_list") {
            data = { workspaces: await sdk.listWorkspaces() };
          } else {
            const { workspace: wsArg, requestId, dryRun, ...rest } = rawArgs;
            const ws = await sdk.resolveWorkspace(typeof wsArg === "string" ? wsArg : options.workspace);
            const method = tool.method!;
            if (dryRun === true) {
              const dryMethod = sdk.dryRun.bind(sdk) as (
                workspace: typeof ws.id,
                methodName: typeof method,
                params: Record<string, unknown>,
              ) => Promise<{ data: unknown }>;
              data = (await dryMethod(ws.id, method, rest)).data;
            } else {
              const callMethod = sdk.call.bind(sdk) as (
                workspace: typeof ws.id,
                methodName: typeof method,
                params: Record<string, unknown>,
                callOptions: { requestId?: string },
              ) => Promise<{ data: unknown }>;
              const result = await callMethod(ws.id, method, rest, {
                ...(typeof requestId === "string" ? { requestId } : {}),
              });
              data = result.data;
            }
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
