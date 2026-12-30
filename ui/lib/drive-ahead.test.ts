// @vitest-environment happy-dom
// The drive that the page was opened with, before Connect's sync brings it.
import {
  DriveCollectionId,
  setDrives,
  type PHGlobal,
} from "@powerhousedao/reactor-browser";
import { driveDocumentModelModule } from "@powerhousedao/shared/document-drive";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ALICE, BOB } from "../screens/testing/documents.js";
import { fakeConnect } from "../screens/testing/fake-connect.js";
import {
  FakeSwitchboard,
  SERVER,
} from "../screens/testing/fake-switchboard.js";
import { listDriveAhead, servedFrom } from "./drive-ahead.js";

type Drive = NonNullable<PHGlobal["drives"]>[number];

const APP = "workspace-app";

const drive = (id: string, slug: string): Drive => {
  const made = driveDocumentModelModule.utils.createDocument();
  return { ...made, header: { ...made.header, id, slug } } as unknown as Drive;
};

let server: FakeSwitchboard;
let connect: ReturnType<typeof fakeConnect>;
let stop: (() => void) | undefined;
/** The remotes Connect's sync has. */
let synced: string[];
/** The drives Connect has a copy of. */
let copies: Drive[];
/** What `/d/<slug>` was asked, and by whom. */
let asked: string[];
let app: string;
let refused: string | undefined;

const other = drive("drive-other", "chat");
const slugs = () => connect.store.drives?.map(({ header }) => header.slug);
const settle = () => new Promise((done) => setTimeout(done, 10));
/** Connect lists what it has copies of, as it does when a drive arrives. */
const arrives = (...now: Drive[]) => setDrives((copies = now));

beforeEach(() => {
  server = new FakeSwitchboard();
  server.put(drive("drive-1", "issueyard"));
  [synced, copies, asked, app, refused] = [[], [], [], APP, undefined];
  vi.stubGlobal("fetch", (url: string | URL, init?: RequestInit) => {
    if (!String(url).includes("/d/")) return server.fetch(url, init as never);
    const token = new Headers(init?.headers).get("authorization") ?? "";
    asked.push(token.replace("Bearer token of ", ""));
    if (refused && token.endsWith(refused))
      return Promise.resolve(Response.json({}, { status: 404 }));
    return Promise.resolve(
      Response.json({ id: "drive-1", meta: { preferredEditor: app } }),
    );
  });
  const get = (id: string) => {
    const copy = copies.find(({ header }) => header.id === id);
    return copy
      ? Promise.resolve(copy)
      : Promise.reject(new Error("not found"));
  };
  const list = () =>
    synced.map((id) => ({
      meta: { collectionId: DriveCollectionId.forDrive(id) },
    }));
  connect = fakeConnect({
    defaultDrivesUrl: `${SERVER}/d/chat`,
    reactorClientModule: {
      client: { get },
      reactorModule: { syncModule: { syncManager: { list } } },
    },
  });
  window.history.replaceState(null, "", "/d/issueyard");
});
afterEach(() => {
  stop?.();
  vi.unstubAllGlobals();
});

async function open() {
  stop = listDriveAhead(APP);
  setDrives([]);
  await settle();
}

it("lists the drive before Connect has a copy of it", async () => {
  await open();
  expect(slugs()).toEqual(["issueyard"]);
  expect(servedFrom("drive-1")).toBe(SERVER);
});

it("keeps it there while other drives arrive, and leaves Connect's own copy alone", async () => {
  await open();
  synced = ["drive-1"];
  arrives(other);
  expect(slugs()).toEqual(["chat", "issueyard"]);
  const own = drive("drive-1", "issueyard");
  arrives(other, own);
  expect(connect.store.drives?.[1]).toBe(own);
  arrives(other);
  expect(slugs()).toEqual(["chat"]);
});

it("doesn't bring back a drive that the person removed", async () => {
  await open();
  synced = ["drive-1"];
  arrives(other);
  synced = [];
  arrives(other);
  expect(slugs()).toEqual(["chat"]);
});

it("asks nothing when Connect lists the drive, or on a page without one", async () => {
  arrives(drive("drive-1", "issueyard"));
  stop = listDriveAhead(APP);
  await settle();
  window.history.replaceState(null, "", "/");
  stop = listDriveAhead(APP);
  await open();
  expect(asked).toEqual([]);
});

it("leaves the drive of another app to Connect, and reads nothing of it", async () => {
  app = "power-chat";
  await open();
  expect(slugs()).toEqual([]);
  expect(server.requests).toEqual([]);
});

it("waits until somebody is signed in", async () => {
  connect.renown.signIn(undefined);
  await open();
  expect(asked).toEqual([]);
  connect.renown.signIn(ALICE);
  await settle();
  expect(slugs()).toEqual(["issueyard"]);
});

it("takes it away when somebody signs in who may not read it", async () => {
  await open();
  refused = BOB.toLowerCase();
  connect.renown.signIn(BOB);
  await settle();
  expect(slugs()).toEqual([]);
  expect(asked.map((who) => who.toLowerCase())).toEqual([
    ALICE.toLowerCase(),
    BOB.toLowerCase(),
  ]);
});
