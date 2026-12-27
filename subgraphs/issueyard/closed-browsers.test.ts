import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startBrowserCleanup } from "./closed-browsers.js";

const start = 1_800_000_000_000;
const grace = 120_000;
function browser(name: string, ackOrdinal = 0, latestOrdinal = 5000) {
  return {
    meta: { name },
    channel: {
      lastHolderPollUtcMs: (): number | undefined => start,
      outbox: {
        ackOrdinal,
        latestOrdinal,
        items: [] as { operations: unknown[] }[],
      },
    },
  };
}
function manager(...remotes: unknown[]) {
  return {
    list: vi.fn(() => remotes),
    remove: vi.fn(async (_name: string) => {}),
  };
}
beforeEach(() => {
  vi.useFakeTimers({ now: start });
  vi.stubEnv("ISSUEYARD_KEEP_CLOSED_BROWSERS", undefined);
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("gives a restored channel that never polled two minutes from creation, then checks every 15 seconds until stopped", async () => {
  const sync = manager(browser("restored"));
  const stop = startBrowserCleanup(sync);
  await vi.advanceTimersByTimeAsync(grace - 1);
  expect(sync.list).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(sync.remove).toHaveBeenCalledWith("restored");
  await vi.advanceTimersByTimeAsync(15000);
  expect(sync.list).toHaveBeenCalledTimes(2);
  stop();
  await vi.advanceTimersByTimeAsync(30000);
  expect(sync.list).toHaveBeenCalledTimes(2);
});

it("keeps a channel this server polls itself", async () => {
  const remote = browser("server");
  remote.channel.lastHolderPollUtcMs = () => undefined;
  const sync = manager(remote);
  startBrowserCleanup(sync);
  await vi.advanceTimersByTimeAsync(grace);
  expect(sync.remove).not.toHaveBeenCalled();
});

it("keeps a browser that polled inside the window even with a full outbox", async () => {
  const remote = browser("active");
  remote.channel.lastHolderPollUtcMs = () => start + 1;
  remote.channel.outbox.items.push({ operations: Array(5000) });
  const sync = manager(remote);
  startBrowserCleanup(sync);
  await vi.advanceTimersByTimeAsync(grace);
  expect(sync.remove).not.toHaveBeenCalled();
});

it("keeps a long idle browser just below both limits", async () => {
  const remote = browser("asleep", 1);
  remote.channel.outbox.items.push({ operations: Array(4999) });
  const sync = manager(remote);
  startBrowserCleanup(sync);
  await vi.advanceTimersByTimeAsync(grace * 5);
  expect(sync.remove).not.toHaveBeenCalled();
  expect(console.info).not.toHaveBeenCalled();
});

it("counts operations across entries even when the cursor gap is small", async () => {
  const remote = browser("full", 10, 11);
  remote.channel.outbox.items.push(
    { operations: Array(4999) },
    { operations: [{}] },
  );
  const sync = manager(remote);
  startBrowserCleanup(sync);
  await vi.advanceTimersByTimeAsync(grace);
  expect(sync.remove).toHaveBeenCalledWith("full");
});

it("uses another remote's latest position when backfill left an empty outbox", async () => {
  const sync = manager(browser("empty", 7, 7), browser("current", 5007, 5007));
  startBrowserCleanup(sync);
  await vi.advanceTimersByTimeAsync(grace);
  expect(sync.remove.mock.calls).toEqual([["empty"]]);
});

it("uses the index head even if nothing has settled", async () => {
  const sync = {
    ...manager(browser("empty", 7, 7)),
    watermark: { status: () => ({ indexHead: 5007, settledThrough: 0 }) },
  };
  startBrowserCleanup(sync);
  await vi.advanceTimersByTimeAsync(grace);
  expect(sync.remove).toHaveBeenCalledWith("empty");
});

it("skips unfamiliar remotes and counts only successful removals", async () => {
  const sync = manager(
    null,
    { meta: { name: "odd" }, channel: {} },
    browser("gone"),
    browser("one"),
    browser("two"),
  );
  sync.remove.mockRejectedValueOnce(new Error("gone"));
  startBrowserCleanup(sync);
  await vi.advanceTimersByTimeAsync(grace);
  expect(sync.remove.mock.calls).toEqual([["gone"], ["one"], ["two"]]);
  expect(vi.mocked(console.info).mock.calls).toEqual([
    [expect.stringMatching(/2/)],
  ]);
  expect(vi.mocked(console.info).mock.calls.flat().join(" ")).not.toMatch(
    /gone|one|two/,
  );
});

it.each([undefined, {}, { list: () => null, remove: vi.fn() }])(
  "warns once for an unavailable sync manager (%#)",
  async (sync) => {
    startBrowserCleanup(sync);
    await vi.advanceTimersByTimeAsync(grace * 2);
    expect(console.warn).toHaveBeenCalledTimes(1);
  },
);

it("waits for each removal and skips ticks while busy", async () => {
  const second = browser("second");
  const sync = manager(browser("first"), second, browser("third"));
  const pending = Promise.withResolvers<void>();
  sync.remove.mockReturnValueOnce(pending.promise);
  startBrowserCleanup(sync);
  await vi.advanceTimersByTimeAsync(grace + 30000);
  expect(sync.list).toHaveBeenCalledTimes(1);
  expect(sync.remove.mock.calls).toEqual([["first"]]);
  second.channel.lastHolderPollUtcMs = () => Date.now();
  pending.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(sync.remove.mock.calls).toEqual([["first"], ["third"]]);
});

it("leaves cleanup off when asked", async () => {
  vi.stubEnv("ISSUEYARD_KEEP_CLOSED_BROWSERS", "1");
  const sync = manager(browser("closed"));
  startBrowserCleanup(sync);
  await vi.advanceTimersByTimeAsync(grace * 2);
  expect(sync.list).not.toHaveBeenCalled();
});

it("leaves a replacement channel with the same name alone", async () => {
  const sync = {
    ...manager(browser("returning")),
    getByName: () => browser("returning"),
  };
  startBrowserCleanup(sync);
  await vi.advanceTimersByTimeAsync(grace);
  expect(sync.remove).not.toHaveBeenCalled();
});
