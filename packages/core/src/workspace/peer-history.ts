// Purpose: Describes which write session supplied each peer's operation range and compares shared prefixes.

export type PeerSession = { readonly start: number; readonly id: string };
export type PeerHistory = { readonly end: number; readonly sessions: readonly PeerSession[] };
export type PeerHistories = Readonly<Record<string, PeerHistory>>;

export function sessionAt(history: PeerHistory, counter: number): string | undefined {
  return counter < history.end ? history.sessions.findLast(({ start }) => start <= counter)?.id : undefined;
}

export function samePrefix(left: PeerHistory, right: PeerHistory): boolean {
  const end = Math.min(left.end, right.end);
  // A session beginning at the end of the shared range cannot disagree with that range.
  for (let index = 0; ; index++) {
    const a = left.sessions[index];
    const b = right.sessions[index];
    if ((a?.start ?? end) >= end && (b?.start ?? end) >= end) {
      return true;
    }
    if (a?.start !== b?.start || a?.id !== b?.id) {
      return false;
    }
  }
}

/** Copies and validates history metadata at the boundary with snapshots and other replicas. */
export function readHistories(source: PeerHistories): Map<string, PeerHistory> {
  const histories = new Map<string, PeerHistory>();
  for (const [peer, history] of Object.entries(source)) {
    if (!/^[1-9]\d*$/.test(peer) || !Number.isSafeInteger(history.end) || history.end <= 0) {
      throw new Error(`invalid workspace history for peer ${peer}`);
    }
    let last = -1;
    const sessions = history.sessions.map(({ start, id }) => {
      if (
        !Number.isSafeInteger(start) ||
        start <= last ||
        start >= history.end ||
        typeof id !== "string" ||
        id === ""
      ) {
        throw new Error(`invalid workspace write session for peer ${peer}`);
      }
      last = start;
      return { start, id };
    });
    if (sessions[0]?.start !== 0) {
      throw new Error(`workspace history for peer ${peer} must start at counter 0`);
    }
    histories.set(peer, { end: history.end, sessions });
  }
  return histories;
}
