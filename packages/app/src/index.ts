// Purpose: Exports the transport-agnostic @lode/app use-case executor, query port, and contract types.

export * from "./contract.ts";
export { executeAppMethod, type ExecuteAppOptions } from "./execute.ts";
export type { QueryPort, QueryPortSearchRequest, QueryPortSearchResult } from "./ports.ts";
export { normalizeJournalDate, resolveReadTarget, resolveWriteTarget, todayIsoDate } from "./target.ts";
