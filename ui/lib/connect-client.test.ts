import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store: Record<string, unknown> = {};
const { invalidateDriveNodes, refreshDrive } = vi.hoisted(() => ({
  invalidateDriveNodes: vi.fn(),
  refreshDrive: vi.fn(() => Promise.resolve()),
}));
vi.mock("@powerhousedao/reactor-browser", () => ({
  getPHStore: () => store,
  invalidateDriveNodes,
  refreshDrive,
}));
const {
  catchUp,
  changedSince,
  COMPARE_MS,
  connectIsClient,
  keepFresh,
  RENEW_MS,
  serverWithoutCopies,
} = await import("./connect-client.js");

const doc = (id: string, revision: number) => ({
  header: { id, documentType: "x/y", revision: { global: revision } },
});
const answer = (revisions: Record<string, number>) =>
  vi.fn((_query: string, ids: Record<string, string>) =>
    Promise.resolve(
      Object.fromEntries(
        Object.entries(ids).map(([key, id]) => [
          key.replace("i", "d"),
          id in revisions
            ? {
                document: {
                  revisionsList: [{ scope: "global", revision: revisions[id] }],
                },
              }
            : null,
        ]),
      ),
    ),
  );
const kept = (value: unknown) =>
  Object.assign(Promise.resolve(value), { value });

let release: ReturnType<typeof vi.fn>;
let subscribe: ReturnType<typeof vi.fn>;
let get: ReturnType<typeof vi.fn>;
let hidden = false;
let page: EventTarget;

beforeEach(() => {
  vi.useFakeTimers();
  release = vi.fn();
  subscribe = vi.fn(() => release);
  get = vi.fn(() => Promise.resolve());
  Object.assign(store, {
    reactorClient: { describeRouting: () => ({}), subscribe },
    reactorClientModule: undefined,
    defaultDrivesUrl: "https://switchboard.example.org/d/one",
    selectedDriveId: "drive",
    drives: [doc("drive", 4), doc("other", 1)],
    documentCache: {
      documents: new Map<string, unknown>([
        ["a", kept(doc("a", 7))],
        ["b", kept(doc("b", 2))],
        ["waits", Promise.resolve()],
      ]),
      get,
    },
  });
  page = Object.assign(new EventTarget(), {});
  Object.defineProperty(page, "hidden", { get: () => hidden });
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", new EventTarget());
  hidden = false;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("a Connect that keeps no copies", () => {
  it("is told from one with a reactor of its own and from another host", () => {
    expect(connectIsClient()).toBe(true);
    expect(connectIsClient({ ...store, reactorClientModule: {} })).toBe(false);
    expect(connectIsClient({ reactorClient: {} })).toBe(false);
    expect(connectIsClient(undefined)).toBe(true);
  });

  it.each([
    ["https://a.example/d/x", "https://a.example"],
    ["https://a.example/sub/path/d/x", "https://a.example/sub/path"],
    ["https://a.example/x", undefined],
    ["nonsense", undefined],
    [undefined, undefined],
  ])("%s is served by %s", (defaultDrivesUrl, server) => {
    expect(serverWithoutCopies({ ...store, defaultDrivesUrl })).toBe(server);
  });

  it("names no server where there is a reactor", () => {
    expect(
      serverWithoutCopies({ ...store, reactorClientModule: {} }),
    ).toBeUndefined();
  });
});

describe("after a gap", () => {
  it("loads only what the server has newer, and the open drive with its list", async () => {
    await catchUp(answer({ drive: 5, a: 7, b: 3 }));
    expect(refreshDrive).toHaveBeenCalledExactlyOnceWith(
      store.reactorClient,
      "drive",
    );
    expect(invalidateDriveNodes).toHaveBeenCalledExactlyOnceWith("drive");
    expect(get.mock.calls).toEqual([["b", true]]);
  });

  it("asks once for many, and leaves alone what it gets no answer about", async () => {
    const ask = answer({});
    const held = Array.from({ length: 120 }, (_, i) => doc(`d${i}`, 1));
    expect(await changedSince(held, ask)).toEqual([]);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("does nothing where Connect syncs", async () => {
    store.reactorClientModule = {};
    const ask = answer({ a: 9 });
    await catchUp(ask);
    expect(ask).not.toHaveBeenCalled();
    expect(keepFresh(ask)()).toBeUndefined();
    expect(subscribe).not.toHaveBeenCalled();
  });
});

describe("while an app is open", () => {
  it("asks for the live connection again and compares now and then", async () => {
    const ask = answer({ drive: 4 });
    const stop = keepFresh(ask);
    expect(subscribe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RENEW_MS);
    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(release).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(COMPARE_MS - RENEW_MS);
    expect(ask).toHaveBeenCalledTimes(1);
    stop();
    expect(release).toHaveBeenCalledTimes(3);
  });

  it("rests while nobody sees the page, and looks at once when it is back", async () => {
    const ask = answer({ drive: 4 });
    const stop = keepFresh(ask);
    hidden = true;
    page.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(10 * COMPARE_MS);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
    hidden = false;
    page.dispatchEvent(new Event("visibilitychange"));
    expect(ask).toHaveBeenCalledTimes(1);
    stop();
  });

  it("runs once per page, until the last app closes", async () => {
    const ask = answer({});
    const one = keepFresh(ask);
    const two = keepFresh(ask);
    expect(subscribe).toHaveBeenCalledTimes(1);
    one();
    one();
    await vi.advanceTimersByTimeAsync(RENEW_MS);
    expect(subscribe).toHaveBeenCalledTimes(2);
    two();
    await vi.advanceTimersByTimeAsync(RENEW_MS);
    expect(subscribe).toHaveBeenCalledTimes(2);
  });
});
