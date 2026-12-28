import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HIDDEN_CLOSE_MS } from "./change-feed.js";
import { graphqlIndexApi, httpCode, type ChangeBatch } from "./index-api.js";

/** The connections made, each with what the page asked on it. */
const sockets: FakeSocket[] = [];
class FakeSocket {
  open = true;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    sockets.push(this);
  }
  readonly sent: string[] = [];
  send(message: string) {
    this.sent.push(message);
  }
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

it("goes on from the last change it heard of when the page is looked at again", async () => {
  const { stop } = await listen(1);
  sockets[0].changes("41");
  await show("hidden");
  await vi.advanceTimersByTimeAsync(HIDDEN_CLOSE_MS);
  await show("visible");
  sockets[1].says({ type: "connection_ack" });
  expect(sockets[1].sent.at(-1)).toContain('"cursor":"41"');
  stop();
});

it("makes a connection of their own for somebody who signs in on the same page", async () => {
  const signIn = (address: string) =>
    vi.stubGlobal("window", { ph: { renown: { user: { address } } } });
  signIn("0xA");
  const { heard, stop } = await listen(1);
  signIn("0xB");
  const theirs: ChangeBatch[] = [];
  const stopTheirs = client().watchChanges({ workspaceId: "w" }, (batch) =>
    theirs.push(batch),
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(sockets).toHaveLength(2);
  sockets[0].changes("i1");
  expect(heard[0]).toHaveLength(1);
  expect(theirs).toEqual([]);
  stop();
  stopTheirs();
  expect(opened()).toBe(0);
});

it("makes no connection for a part that is gone before its token came", async () => {
  client().watchChanges({ workspaceId: "w" }, () => undefined)();
  await vi.advanceTimersByTimeAsync(0);
  expect(opened()).toBe(0);
});

it("has everybody read again as soon as a restarted Switchboard answers", async () => {
  let up = true;
  vi.stubGlobal("fetch", () =>
    Promise.resolve(
      up
        ? Response.json({ data: { indexStatus: { cursor: "c1" } } })
        : new Response("not yet", { status: 503 }),
    ),
  );
  const { heard, stop } = await listen(2);
  expect(heard[0]).toHaveLength(0);

  // Nobody is sent to a server that isn't there.
  up = false;
  sockets[0].close();
  await vi.advanceTimersByTimeAsync(120_000);
  sockets.slice(1).forEach((socket) => socket.open && socket.close());
  expect(heard[0]).toHaveLength(0);

  up = true;
  const before = sockets.length;
  await vi.advanceTimersByTimeAsync(3000);
  expect(heard.map((mine) => mine.map((batch) => batch.reset))).toEqual([
    [true],
    [true],
  ]);
  // The socket is asked for right away, and says nothing twice.
  expect(sockets.length).toBeGreaterThan(before);
  sockets.at(-1)!.says({ type: "connection_ack" });
  expect(heard[0]).toHaveLength(1);
  stop();
});

it("has everybody read again when only the connection was lost", async () => {
  const { heard, stop } = await listen(1);
  sockets[0].close();
  await vi.advanceTimersByTimeAsync(1000);
  expect(sockets).toHaveLength(2);
  sockets[1].says({ type: "connection_ack" });
  expect(heard[0]).toEqual([{ cursor: "", changes: [], reset: true }]);
  stop();
});

it("doesn't make the page read without end when each subscription is refused", async () => {
  vi.stubGlobal("fetch", () =>
    Promise.resolve(Response.json({ data: { indexStatus: { cursor: "c" } } })),
  );
  const { heard, stop } = await listen(1);
  const refuse = () => {
    const socket = sockets.at(-1)!;
    if (!socket.open) return;
    socket.says({ type: "connection_ack" });
    socket.says({ type: "error" });
  };
  for (let second = 0; second < 300; second += 1) {
    refuse();
    await vi.advanceTimersByTimeAsync(1000);
  }
  expect(sockets.length).toBeLessThan(20);
  expect(heard[0].length).toBeLessThan(20);
  stop();
});

it("knows a Switchboard that is starting from one that says no", () => {
  expect([404, 502, 503, 504].map(httpCode)).toEqual(Array(4).fill("NETWORK"));
  expect([400, 429, 500].map(httpCode)).toEqual(Array(3).fill("UNKNOWN"));
  expect(httpCode(401)).toBe("UNAUTHENTICATED");
});
