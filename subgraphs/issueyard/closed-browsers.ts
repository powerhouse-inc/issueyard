// Closed browsers can hold up the queue that sends changes to everyone.
// A returning browser registers again and can miss an older, offline change,
// just as with Powerhouse's own removal. Drop this once Powerhouse removes
// silent browsers in time.
const idleMs = 120_000;

type Remote = {
  meta?: { name: string };
  channel?: {
    lastHolderPollUtcMs?(): number | undefined;
    outbox?: {
      ackOrdinal: number;
      latestOrdinal: number;
      items: readonly { operations: readonly unknown[] }[];
    };
  };
};

type Manager = {
  list(): (Remote | null)[] | Promise<(Remote | null)[]>;
  remove(name: string): Promise<void>;
  getByName?(name: string): Remote;
  watermark?: { status?(): { indexHead: number } };
};

function position(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function behind(remote: Remote, head: number, limit: number) {
  const outbox = remote.channel?.outbox;
  if (!outbox || !position(outbox.latestOrdinal)) return false;
  const ack = outbox.ackOrdinal;
  if (!position(ack)) return false;
  if (head - ack >= limit) return true;
  let count = 0;
  for (const entry of outbox.items) {
    if (!Array.isArray(entry.operations)) return false;
    count += entry.operations.length;
    if (count >= limit) return true;
  }
  return false;
}

export async function removeClosedBrowsers(
  manager: unknown,
  cutoff: number,
  limit = 5_000,
) {
  const sync = manager as Manager | undefined;
  if (typeof sync?.list !== "function" || typeof sync.remove !== "function")
    return false;
  const remotes = await sync.list();
  if (!Array.isArray(remotes)) return false;
  // The cached index head can be far ahead of the settled watermark at startup.
  const indexHead = sync.watermark?.status?.().indexHead;
  let head = position(indexHead) ? indexHead : 0;
  for (const remote of remotes) {
    const latest = remote?.channel?.outbox?.latestOrdinal;
    if (position(latest)) head = Math.max(head, latest);
  }
  let removed = 0;
  for (const remote of remotes) {
    try {
      if (!remote) continue;
      const name = remote.meta?.name;
      if (typeof name !== "string" || !name) continue;
      // Another removal may have given this browser time to reconnect.
      if (sync.getByName && sync.getByName(name) !== remote) continue;
      // Powerhouse initializes this to channel creation time on restart.
      const last = remote.channel?.lastHolderPollUtcMs?.();
      if (!position(last) || last > cutoff || !behind(remote, head, limit))
        continue;
      await sync.remove(name);
      removed++;
    } catch {
      // A remote may have gone away or changed shape. Try the next one.
    }
  }
  if (removed)
    console.info(`Issueyard removed ${removed} closed browser connections.`);
  return true;
}

export function startBrowserCleanup(manager: unknown): () => void {
  if (process.env.ISSUEYARD_KEEP_CLOSED_BROWSERS === "1") return () => {};
  const started = Date.now();
  let busy = false;
  const timer = setInterval(() => {
    const cutoff = Date.now() - idleMs;
    if (busy || cutoff < started) return;
    busy = true;
    void removeClosedBrowsers(manager, cutoff)
      .catch(() => false)
      .then((supported) => {
        busy = false;
        if (!supported) {
          clearInterval(timer);
          console.warn(
            "Issueyard cannot clean up closed browsers with this sync manager.",
          );
        }
      });
  }, 15_000);
  timer.unref();
  return () => clearInterval(timer);
}
