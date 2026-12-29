// @vitest-environment happy-dom
// The bytes of attachments: one load for everything that shows a file, kept
// up for about two minutes while someone looks, and never without an end.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  bytesOnce,
  forgetBytes,
  heldOf,
  loadAgain,
  PAUSES_MS,
  seedBytes,
  watchBytes,
  type Load,
} from "./bytes.js";

const tell = () => undefined;
const failing = () => vi.fn<Load>(() => Promise.reject(new Error("not yet")));
const show = (state: "visible" | "hidden") => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  forgetBytes();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("loads a file once, whoever shows it", async () => {
  const load = vi.fn<Load>(() => Promise.resolve(new Blob(["a"])));
  watchBytes("a", load, tell);
  watchBytes("a", load, tell);
  await vi.advanceTimersByTimeAsync(0);
  expect(heldOf("a")).toMatchObject({ is: "ready" });
  await bytesOnce("a", load);
  expect(load).toHaveBeenCalledOnce();
});

it("gives up after some two minutes, and starts anew when asked", async () => {
  const load = failing();
  watchBytes("a", load, tell);
  await vi.advanceTimersByTimeAsync(110_000);
  expect(heldOf("a")).toMatchObject({ is: "loading" });
  await vi.advanceTimersByTimeAsync(20_000);
  expect(heldOf("a")).toEqual({ is: "failed" });
  expect(load).toHaveBeenCalledTimes(PAUSES_MS.length + 1);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(load).toHaveBeenCalledTimes(PAUSES_MS.length + 1);

  load.mockImplementation(() => Promise.resolve(new Blob(["a"])));
  loadAgain("a");
  await vi.advanceTimersByTimeAsync(0);
  expect(heldOf("a")).toMatchObject({ is: "ready" });
});

it("asks for nothing once nobody looks, or in a tab out of sight", async () => {
  const load = failing();
  const leave = watchBytes("a", load, tell);
  await vi.advanceTimersByTimeAsync(0);
  show("hidden");
  await vi.advanceTimersByTimeAsync(300_000);
  expect(load).toHaveBeenCalledTimes(1);
  show("visible");
  await vi.advanceTimersByTimeAsync(0);
  expect(load).toHaveBeenCalledTimes(2);
  leave();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(load.mock.calls.length).toBeLessThanOrEqual(3);
  expect(heldOf("a")).toBeUndefined();
});

it("stops a load that nothing shows any more, but not between two views", async () => {
  const signals: AbortSignal[] = [];
  const load: Load = (signal) => {
    signals.push(signal);
    return new Promise(() => undefined);
  };
  const leave = watchBytes("a", load, tell);
  leave();
  const leaveNext = watchBytes("a", load, tell);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(signals).toHaveLength(1);
  expect(signals[0].aborted).toBe(false);
  leaveNext();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(signals[0].aborted).toBe(true);
});

it("keeps what was just attached, and lets go of the oldest when it gets much", () => {
  const load = failing();
  seedBytes("new", new Blob(["a"]));
  watchBytes("new", load, tell);
  expect(load).not.toHaveBeenCalled();
  const large = new Blob([new Uint8Array(40 * 1024 * 1024)]);
  for (const ref of ["b", "c", "d"]) seedBytes(ref, large);
  expect(heldOf("new")).toMatchObject({ is: "ready" });
  expect(heldOf("b")).toBeUndefined();
  expect(heldOf("d")).toMatchObject({ is: "ready" });
});

it("gives up a load that stands still, but not one that comes slowly", async () => {
  const signals: AbortSignal[] = [];
  let come: ((percent?: number) => void) | undefined;
  const load: Load = (signal, onProgress) => {
    signals.push(signal);
    come = onProgress;
    return new Promise(() => undefined);
  };
  watchBytes("a", load, tell);
  for (let i = 0; i < 10; i++) {
    await vi.advanceTimersByTimeAsync(20_000);
    come?.(i);
  }
  expect(signals).toHaveLength(1);
  expect(heldOf("a")).toMatchObject({ is: "loading", percent: 9 });
  await vi.advanceTimersByTimeAsync(300_000);
  expect(signals.every(({ aborted }) => aborted)).toBe(true);
  expect(heldOf("a")).toEqual({ is: "failed" });
});
