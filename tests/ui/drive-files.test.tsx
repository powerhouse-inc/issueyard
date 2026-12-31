// @vitest-environment happy-dom
// One listing of a drive costs two queries for each of its documents, on the
// page's own thread. So a comment must not list the drive again, and a
// stream of new documents must not list it for each one.
import { act, cleanup, renderHook } from "@testing-library/react";
import {
  ISSUE_TYPE,
  notifyDriveChanged,
  RELIST_MS,
  useDriveFiles,
} from "../../ui/lib/workspace.js";

type Listener = (event: { type: string }) => void;

const drive = {
  ids: [] as string[],
  /** The documents whose changes have not arrived. */
  away: new Set<string>(),
  listings: 0,
  listeners: new Set<Listener>(),
  /** A new sign-in makes a new one. */
  signIns: 0,
};

vi.mock("@powerhousedao/reactor-browser", async (orig) => {
  const makeClient = () => ({
    getOutgoingRelationshipEdges: () => {
      drive.listings += 1;
      return Promise.resolve({
        results: drive.ids.map((targetId) => ({
          targetId,
          relationshipType: "drive/child",
          metadata: { documentType: "issueyard/issue" },
        })),
      });
    },
    subscribe: (_search: unknown, listener: Listener) => {
      drive.listeners.add(listener);
      return () => drive.listeners.delete(listener);
    },
  });
  const clients = [makeClient(), makeClient()];
  const getDocuments = (ids: string[]) =>
    Promise.resolve(
      ids
        .filter((id) => !drive.away.has(id))
        .map((id) => ({
          header: { id, documentType: "issueyard/issue" },
          state: { global: {} },
        })),
    );
  return {
    ...(await orig<Record<string, unknown>>()),
    useReactorClient: () => clients[drive.signIns],
    getFullReactorClient: () => clients[drive.signIns],
    useGetDocuments: () => getDocuments,
  };
});

const after = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const send = (type: string) => {
  for (const listener of drive.listeners) listener({ type });
};
const ids = (files: ReturnType<typeof useDriveFiles>) =>
  files?.map((file) => file.id);

beforeEach(() => {
  vi.useFakeTimers();
  drive.ids = ["a", "b"];
  drive.away.clear();
  drive.listings = 0;
  drive.signIns = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("lists the drive once for everything that shows it, and stops when nothing does", async () => {
  const shell = renderHook(() => useDriveFiles("drive"));
  const page = renderHook(() => useDriveFiles("drive"));
  expect(shell.result.current).toBeUndefined();
  await after(0);
  expect(ids(shell.result.current)).toEqual(["a", "b"]);
  expect(page.result.current).toBe(shell.result.current);
  expect(shell.result.current?.[0].documentType).toBe(ISSUE_TYPE);
  expect(drive.listings).toBe(1);
  expect(drive.listeners.size).toBe(1);
  shell.unmount();
  expect(drive.listeners.size).toBe(1);
  page.unmount();
  await after(0);
  expect(drive.listeners.size).toBe(0);
});

it("lists the drive once when React lets go of the page and takes it again at once", async () => {
  // As it does when the page appears: every effect ends and starts anew.
  renderHook(() => useDriveFiles("drive"), { reactStrictMode: true });
  await after(0);
  expect(drive.listings).toBe(1);
  expect(drive.listeners.size).toBe(1);
});

it("doesn't list the drive again for a comment or another change inside an issue", async () => {
  renderHook(() => useDriveFiles("drive"));
  await after(0);
  for (let i = 0; i < 50; i++) send("updated");
  await after(10 * RELIST_MS);
  expect(drive.listings).toBe(1);
});

it("shows an added and a removed issue, and lists a stream of them once per window", async () => {
  const { result } = renderHook(() => useDriveFiles("drive"));
  await after(0);
  drive.ids = ["a", "b", "c"];
  send("child_added");
  await after(0);
  expect(ids(result.current)).toEqual(["a", "b", "c"]);
  for (let i = 0; i < 60; i++) {
    drive.ids = [...drive.ids, `n${String(i).padStart(2, "0")}`];
    send("child_added");
  }
  await after(RELIST_MS);
  expect(result.current).toHaveLength(63);
  expect(drive.listings).toBe(3);
  drive.ids = ["b"];
  await after(RELIST_MS);
  send("child_removed");
  await after(0);
  expect(ids(result.current)).toEqual(["b"]);
});

it("counts every change while a listed document has not arrived", async () => {
  drive.away.add("b");
  renderHook(() => useDriveFiles("drive"));
  await after(0);
  drive.away.clear();
  send("updated");
  await after(0);
  expect(drive.listings).toBe(2);
  await after(RELIST_MS);
  send("updated");
  await after(RELIST_MS);
  expect(drive.listings).toBe(2);
});

it("shows at once what this tab adds itself", async () => {
  const { result } = renderHook(() => useDriveFiles("drive"));
  await after(0);
  send("child_added");
  await after(0);
  drive.ids = ["a", "b", "mine"];
  notifyDriveChanged("drive");
  await after(0);
  expect(ids(result.current)).toEqual(["a", "b", "mine"]);
});

it("keeps what it listed while a new sign-in lists the drive again", async () => {
  const { result, rerender } = renderHook(({ id }) => useDriveFiles(id), {
    initialProps: { id: "drive" },
  });
  await after(0);
  drive.signIns = 1;
  drive.ids = ["a", "b", "c"];
  rerender({ id: "drive" });
  expect(ids(result.current)).toEqual(["a", "b"]);
  await after(0);
  expect(ids(result.current)).toEqual(["a", "b", "c"]);
  // Another drive never shows this one's documents.
  rerender({ id: "another" });
  expect(result.current).toBeUndefined();
});
