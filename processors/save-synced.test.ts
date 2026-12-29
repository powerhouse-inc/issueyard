import { ReactorEventTypes } from "@powerhousedao/reactor";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  JOB_WRITE_READY,
  SAVE_AFTER_MS,
  saveSyncedChanges,
  type SavingReactor,
} from "./save-synced.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const fromSync = { jobMeta: { sourceRemote: "the-switchboard" } };
const fromHere = { jobMeta: {} };

function browser() {
  const listeners: ((type: number, event: unknown) => void)[] = [];
  const flush = vi.fn(() => Promise.resolve());
  const reactor: SavingReactor = {
    reactorModule: {
      eventBus: {
        subscribe: (type, listener) => {
          if (type === JOB_WRITE_READY) listeners.push(listener);
        },
      },
      syncModule: { cursorStorage: { flusher: { flush } } },
    },
  };
  const write = (event: unknown) =>
    listeners.forEach((listener) => listener(JOB_WRITE_READY, event));
  return { reactor, flush, write, listeners };
}

it("listens for the event the reactor sends when changes are written", () => {
  expect(JOB_WRITE_READY).toBe(ReactorEventTypes.JOB_WRITE_READY);
});

it("saves what a sync brings once, however many changes come together", () => {
  const { reactor, flush, write } = browser();
  saveSyncedChanges(reactor);
  write(fromSync);
  write(fromSync);
  vi.advanceTimersByTime(SAVE_AFTER_MS - 1);
  write(fromSync);
  expect(flush).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(flush).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(60_000);
  expect(flush).toHaveBeenCalledTimes(1);
});

it("saves again for what comes later, also after a save that failed", async () => {
  const { reactor, flush, write } = browser();
  flush.mockRejectedValueOnce(new Error("the disk is full"));
  saveSyncedChanges(reactor);
  write(fromSync);
  await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
  write(fromSync);
  await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
  expect(flush).toHaveBeenCalledTimes(2);
});

it("leaves this browser's own changes to Connect", () => {
  const { reactor, flush, write } = browser();
  saveSyncedChanges(reactor);
  write(fromHere);
  write(undefined);
  vi.advanceTimersByTime(60_000);
  expect(flush).not.toHaveBeenCalled();
});

it("listens once to each reactor, though it is called for every drive", () => {
  const { reactor, listeners } = browser();
  saveSyncedChanges(reactor);
  saveSyncedChanges(reactor);
  expect(listeners).toHaveLength(1);
});

it("does nothing on a Connect that saves by itself or runs no reactor", () => {
  const { reactor, listeners } = browser();
  delete reactor.reactorModule?.syncModule?.cursorStorage?.flusher;
  saveSyncedChanges(reactor);
  saveSyncedChanges(undefined);
  saveSyncedChanges({});
  expect(listeners).toHaveLength(0);
});
