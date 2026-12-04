// Purpose: Maps a canonical workspace directory to a short operating-system local endpoint.

import { createHash } from "node:crypto";
import { join } from "node:path";

export function workspaceEndpoint(directory: string): string {
  const key = createHash("sha256").update(directory).digest("hex").slice(0, 32);
  return process.platform === "win32"
    ? `\\\\.\\pipe\\lode-${key}`
    : join("/tmp", `lode-${process.getuid?.() ?? 0}`, `${key}.sock`);
}
