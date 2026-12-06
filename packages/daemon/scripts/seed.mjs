// Purpose: Prepares the shared development seed and prints its workspace directory.

import { parseArgs } from "node:util";
import { developmentSeedRoot, seedWorkspace } from "@lode/daemon/dev-seed";

const { values } = parseArgs({ options: { fresh: { type: "boolean" } } });
const workspace = await seedWorkspace(developmentSeedRoot, { fresh: values.fresh });
process.stdout.write(workspace + "\n");
