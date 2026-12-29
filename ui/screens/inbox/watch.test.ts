import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { graphqlInboxApi } from "./api.js";

const sockets: FakeSocket[] = [];
class FakeSocket {
  open = true;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    sockets.push(this);
  }
  send() {}
  /** A browser tells of the end a little later. */
  close() {
    this.open = false;
    setTimeout(() => this.onclose?.(), 50);
  }
  says(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}
const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
const happens = (event: string) => page.dispatchEvent(new Event(event));
const isOpen = () => sockets.map((each) => each.open);
const minutes = (n: number) => vi.advanceTimersByTimeAsync(n * 60_000);

const onCount = vi.fn();
async function watch() {
  const totals = { unread: 2, newestCreatedAt: null };
  const stop = graphqlInboxApi(
    (() => Promise.resolve({ inboxCount: totals })) as never,
    { origin: "http://x", token: () => Promise.resolve(undefined) },
  ).watch("w", onCount);
  await vi.advanceTimersByTimeAsync(0);
  sockets[0].says({ type: "connection_ack" });
  return stop;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("document", page);
  page.visibilityState = "visible";
  sockets.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("hangs up when the browser puts the page to sleep, and is back with the count when it wakes", async () => {
  const stop = await watch();
  page.visibilityState = "hidden";
  happens("visibilitychange");
  happens("freeze");
  await minutes(10);
  expect(isOpen()).toEqual([false]);
  onCount.mockClear();
  happens("resume");
  page.visibilityState = "visible";
  happens("visibilitychange");
  await minutes(1);
  expect(isOpen()).toEqual([false, true]);
  sockets[1].says({ type: "connection_ack" });
  await vi.advanceTimersByTimeAsync(0);
  expect(onCount).toHaveBeenCalled();
  stop();
  expect(isOpen()).toEqual([false, false]);
});

it("is back when the page is seen, should the browser not say that the sleep is over", async () => {
  const stop = await watch();
  page.visibilityState = "hidden";
  happens("freeze");
  // Woken before the old connection has ended: still only one new one.
  page.visibilityState = "visible";
  happens("visibilitychange");
  await minutes(1);
  expect(isOpen()).toEqual([false, true]);
  stop();
});

it("stays where it is in a page that is only hidden, and mends a break", async () => {
  const stop = await watch();
  page.visibilityState = "hidden";
  happens("visibilitychange");
  await minutes(5);
  expect(isOpen()).toEqual([true]);
  sockets[0].close();
  await minutes(1);
  expect(isOpen()).toEqual([false, true]);
  stop();
  await minutes(5);
  expect(sockets).toHaveLength(2);
});
