// Purpose: Computes the daemon build identity from package metadata and the shared wire protocol version.

import { protocolVersion } from "@lode/protocol";
import daemonPackage from "../package.json" with { type: "json" };

export const DAEMON_BUILD = `${daemonPackage.version}-p${protocolVersion}`;
