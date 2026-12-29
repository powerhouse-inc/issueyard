/**
 * Puts the changes a sync brings on this browser's disk soon after they
 * arrive.
 *
 * Connect's reactor writes to memory and saves to disk before it moves a
 * drive's sync position on. Changes that arrive out of order don't move the
 * position, so nothing saves them, and yet the Switchboard is told that they
 * are here and never sends them again: leaving the page then loses them.
 * Seen with Connect 6.3.18 and a first sync of more than a hundred changes.
 */
import {
  getPHStore,
  type ProcessorFactoryBuilder,
} from "@powerhousedao/reactor-browser";

/** `ReactorEventTypes.JOB_WRITE_READY` of the reactor: a job's changes are written. */
export const JOB_WRITE_READY = 10003;

/**
 * How long changes may wait. A sync asks for more every two seconds, and
 * that is when it reports what it has.
 */
export const SAVE_AFTER_MS = 500;

export type SavingReactor = {
  reactorModule?: {
    eventBus?: {
      subscribe(
        type: number,
        listener: (type: number, event: unknown) => void,
      ): unknown;
    };
    syncModule?: {
      cursorStorage?: { flusher?: { flush?: () => Promise<void> } };
    };
  };
};

/** The reactors that are looked after: Connect makes a new one after some sign-ins. */
const watched = new WeakSet();

/** Whether the job's changes came from a sync rather than from this browser. */
const isSynced = (event: unknown) =>
  !!(event as { jobMeta?: { sourceRemote?: string } } | undefined)?.jobMeta
    ?.sourceRemote;

/** Saves what each sync brings to `reactor`, from now on. Does nothing on a Connect that has no such delay. */
export function saveSyncedChanges(reactor: SavingReactor | undefined): void {
  const { eventBus, syncModule } = reactor?.reactorModule ?? {};
  const flusher = syncModule?.cursorStorage?.flusher;
  if (!reactor || !eventBus || typeof flusher?.flush !== "function") return;
  if (watched.has(reactor)) return;
  watched.add(reactor);
  let timer: ReturnType<typeof setTimeout> | undefined;
  eventBus.subscribe(JOB_WRITE_READY, (_type, event) => {
    if (timer !== undefined || !isSynced(event)) return;
    timer = setTimeout(() => {
      timer = undefined;
      // What a failed save leaves behind, the next one saves.
      flusher.flush?.().catch(() => undefined);
    }, SAVE_AFTER_MS);
  });
}

/**
 * No processor: Connect calls it for each drive of the browser once its
 * reactor runs, on every page, whichever app is open.
 */
export const saveSyncedBuilder: ProcessorFactoryBuilder =
  async () => async () => {
    saveSyncedChanges(
      getPHStore()?.reactorClientModule as SavingReactor | undefined,
    );
    return [];
  };
