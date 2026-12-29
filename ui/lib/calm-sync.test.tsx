// @vitest-environment happy-dom
import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ASKS_ITSELF, PULL_EVENT, useCalmSync } from "./calm-sync.js";
import type { ChangeBatch, IndexApi } from "./index-api.js";
import { IndexApiProvider } from "./use-index-api.js";

const listeners = new Set<(batch: ChangeBatch) => void>();
const api = {
  watchChanges: (_: unknown, onBatch: (batch: ChangeBatch) => void) => {
    listeners.add(onBatch);
    return () => listeners.delete(onBatch);
  },
} as unknown as IndexApi;
const wrapper = ({ children }: { children: ReactNode }) => (
  <IndexApiProvider api={api}>{children}</IndexApiProvider>
);
const open = () =>
  renderHook(() => useCalmSync("drive", "workspace"), { wrapper });
const asking = () => [
  ...((globalThis as { [ASKS_ITSELF]?: Set<string> })[ASKS_ITSELF] ?? []),
];
const tell = (batch: Partial<ChangeBatch>) => {
  for (const listener of listeners)
    listener({ cursor: "1", changes: [], reset: false, ...batch });
};

const pulled: unknown[] = [];
const onPull = (event: Event) => pulled.push((event as CustomEvent).detail);
const finger = (coarse: boolean) =>
  vi.stubGlobal("matchMedia", () => ({ matches: coarse }));

beforeEach(() => {
  vi.useFakeTimers();
  pulled.length = 0;
  window.addEventListener(PULL_EVENT, onPull);
});
afterEach(() => {
  cleanup();
  window.removeEventListener(PULL_EVENT, onPull);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("asks for its own drive on a phone, when the index has news", () => {
  finger(true);
  const { unmount } = open();
  expect(asking()).toEqual(["drive"]);
  expect(pulled).toEqual([{ driveId: "drive" }]);
  tell({});
  vi.advanceTimersByTime(1000);
  expect(pulled).toHaveLength(1);
  tell({ reset: true });
  // The queue of the sync isn't ready yet.
  vi.advanceTimersByTime(300);
  expect(pulled).toHaveLength(1);
  vi.advanceTimersByTime(100);
  expect(pulled).toHaveLength(2);
  unmount();
  expect(asking()).toEqual([]);
  expect(listeners.size).toBe(0);
  // The pace is looked at once more, now that Connect must ask again.
  expect(pulled).toHaveLength(3);
  vi.advanceTimersByTime(60_000);
  expect(pulled).toHaveLength(3);
});

it("asks again for a while, as the Switchboard may be slow", () => {
  finger(true);
  open();
  pulled.length = 0;
  tell({ reset: true });
  vi.advanceTimersByTime(60_000);
  expect(pulled).toHaveLength(4);
});

it("asks no more often than Connect would while changes keep coming", () => {
  finger(true);
  open();
  pulled.length = 0;
  for (let n = 0; n < 600; n++) {
    tell({ reset: true });
    vi.advanceTimersByTime(100);
  }
  expect(pulled.length).toBeGreaterThan(25);
  expect(pulled.length).toBeLessThanOrEqual(31);
});

it("leaves a computer at Connect's own pace", () => {
  finger(false);
  open();
  expect(asking()).toEqual([]);
  expect(listeners.size).toBe(0);
  expect(pulled).toEqual([]);
});
