// Purpose: Maps a canonical user profile to one operating-system local endpoint.

import { createHash } from "node:crypto";
import { join } from "node:path";

export function daemonEndpoint(profile: string): string {
  const key = createHash("sha256").update(profile).digest("hex").slice(0, 32);
  return process.platform === "win32"
    ? `\\\\.\\pipe\\lode-${key}`
    : join("/tmp", `lode-${process.getuid?.() ?? 0}`, `${key}.sock`);
}
