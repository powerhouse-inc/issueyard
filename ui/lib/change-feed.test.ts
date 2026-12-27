import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HIDDEN_CLOSE_MS } from "./change-feed.js";
import { graphqlIndexApi, type ChangeBatch } from "./index-api.js";

/** The connections made, each with what the page asked on it. */
const sockets: FakeSocket[] = [];
class FakeSocket {
  open = true;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    sockets.push(this);
  }
  send() {}
  close() {
    this.open = false;
    this.onclose?.();
  }
  says(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  changes(id: string) {
    const change = { kind: "ISSUE", id, projectId: null };
    const indexChanges = { cursor: id, changes: [change], reset: false };
    this.says({ type: "next", payload: { data: { indexChanges } } });
  }
}
const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
const show = (state: "visible" | "hidden") => {
  page.visibilityState = state;
  page.dispatchEvent(new Event("visibilitychange"));
  return vi.advanceTimersByTimeAsync(0);
};
const token = () => Promise.resolve("t");
/** As each part of a page has it: a client of its own. */
const client = (who = token) =>
  graphqlIndexApi({ origin: "https://yard.example", token: who });
const opened = () => sockets.filter((socket) => socket.open).length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("document", page);
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
  page.visibilityState = "visible";
  sockets.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function listen(times: number) {
  const heard: ChangeBatch[][] = Array.from({ length: times }, () => []);
  const stops = heard.map((mine) =>
    client().watchChanges({ workspaceId: "w" }, (batch) => mine.push(batch)),
  );
  await vi.advanceTimersByTimeAsync(0);
  sockets[0]?.says({ type: "connection_ack" });
  return { heard, stop: () => stops.forEach((each) => each()) };
}

it("has one connection for a page, however many listen", async () => {
  const { heard, stop } = await listen(8);
  expect(sockets).toHaveLength(1);
  sockets[0].changes("i1");
  expect(heard.map((mine) => mine.length)).toEqual(Array(8).fill(1));

  // Another workspace, and another person, have their own.
  const others = [
    client().watchChanges({ workspaceId: "v" }, () => undefined),
    client(() => Promise.resolve("u")).watchChanges(
      { workspaceId: "w" },
      () => undefined,
    ),
  ];
  await vi.advanceTimersByTimeAsync(0);
  expect(sockets).toHaveLength(3);
  stop();
  others.forEach((each) => each());
  expect(opened()).toBe(0);
});

it("tells a hidden page nothing, and once when it is looked at again", async () => {
  const { heard, stop } = await listen(1);
  await show("hidden");
  sockets[0].changes("i1");
  sockets[0].changes("i2");
  expect(heard[0]).toEqual([]);
  await show("visible");
  expect(heard[0]).toEqual([{ cursor: "", changes: [], reset: true }]);

  // A short look away, in which nothing happened, asks for nothing.
  await show("hidden");
  await show("visible");
  expect(heard[0]).toHaveLength(1);

  await show("hidden");
  await vi.advanceTimersByTimeAsync(HIDDEN_CLOSE_MS);
  expect(opened()).toBe(0);
  await show("visible");
  expect(opened()).toBe(1);
  expect(heard[0]).toHaveLength(2);
  stop();
  expect(opened()).toBe(0);
});

it("makes no connection for a part that is gone before its token came", async () => {
  client().watchChanges({ workspaceId: "w" }, () => undefined)();
  await vi.advanceTimersByTimeAsync(0);
  expect(opened()).toBe(0);
});
