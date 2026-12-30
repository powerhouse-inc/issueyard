// @vitest-environment happy-dom
// Issueyard on the Switchboard: what it asks for, for whom, and when Connect's
// copy of the drive is used instead. The client is the real one, over a
// Switchboard that answers from memory.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useDrives } from "@powerhousedao/reactor-browser";
import type { PHDocument } from "document-model";
import { ReactorGroupV1 } from "@powerhousedao/reactor-group";
import { useLayoutEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  ALICE,
  BOB,
  issue,
  project,
  workspace,
} from "../screens/testing/documents.js";
import { fakeConnect } from "../screens/testing/fake-connect.js";
import { FakeIndexApi } from "../screens/testing/fake-index-api.js";
import {
  FakeSwitchboard,
  SERVER,
} from "../screens/testing/fake-switchboard.js";
import { attachPolicy } from "./document-policy.js";
import { DriveClientProvider, forgetRead, OtherDrive } from "./drive-client.js";
import { openClient } from "./open-client.js";
import {
  addDocument,
  getFullReactorClient,
  useAccountReactorClient,
  useFullReactorClient,
  useReactorClient,
} from "./reactor.js";
import { driveDocumentModelModule } from "@powerhousedao/shared/document-drive";
import { createPlan } from "../screens/plan/create.js";
import { useDriveFiles, useWorkspaceData } from "./workspace.js";

const DRIVE = "drive-1";
let server: FakeSwitchboard;
let connect: ReturnType<typeof fakeConnect>;
let api: FakeIndexApi;

/** A client of Connect that is only told apart from another. */
const connects = (name: string) => ({
  name,
  read: { get: () => undefined },
  write: {},
  subscribe: () => () => undefined,
  getOutgoingRelationshipEdges: () => Promise.resolve({ results: [] }),
});

function group(id: string, members: string[]): PHDocument {
  const made = ReactorGroupV1.utils.createDocument() as unknown as PHDocument;
  return {
    ...made,
    header: { ...made.header, id, documentType: "powerhouse/reactor-group" },
    state: { ...made.state, global: { members } } as never,
  };
}

/** A workspace with `count` issues, in which ALICE and BOB are members. */
function fill(count: number) {
  const space = workspace();
  const web = project({ workspaceId: space.header.id });
  const documents: PHDocument[] = [
    space,
    web,
    group("roster-owners", [ALICE]),
    group("roster-admins", []),
    group("roster-members", [BOB]),
    group("roster-guests", []),
    group("roster-bots", []),
  ];
  for (let i = 0; i < count; i++)
    documents.push(
      issue({ id: `issue-${i}`, projectId: web.header.id, title: `No ${i}` }),
    );
  for (const document of documents) server.put(document, DRIVE);
  server.put(driveDocumentModelModule.utils.createDocument(), undefined, DRIVE);
  return { space, web };
}

/** What the screens get, as the last render had it. */
const seen: {
  data?: ReturnType<typeof useWorkspaceData>;
  client?: unknown;
  full?: unknown;
  account?: unknown;
} = {};
function Screen() {
  const now = {
    data: useWorkspaceData(DRIVE, useDriveFiles(DRIVE)),
    client: useReactorClient(),
    full: useFullReactorClient(),
    account: useAccountReactorClient(),
  };
  useLayoutEffect(() => {
    Object.assign(seen, now);
  });
  return null;
}
const titles = () =>
  seen.data?.issues.map((one) => one.state.global.title) ?? [];

const open = (children = <Screen />) =>
  render(
    <DriveClientProvider server={SERVER} api={api}>
      {children}
    </DriveClientProvider>,
  );
const settle = (ms = 20) =>
  act(() => new Promise((resolve) => setTimeout(resolve, ms)));

beforeEach(() => {
  server = new FakeSwitchboard();
  vi.stubGlobal("fetch", server.fetch);
  connect = fakeConnect({
    reactorClientModule: { client: connects("copy") },
    reactorClient: connects("copy"),
    documentCache: undefined,
  });
  api = new FakeIndexApi();
  for (const key of Object.keys(seen) as (keyof typeof seen)[])
    delete seen[key];
});
afterEach(() => {
  cleanup();
  forgetRead();
  vi.unstubAllGlobals();
});

/** What the cache of the client that is open now holds, whenever it is asked. */
const held = () => {
  const { cache } = openClient() as unknown as {
    cache: { documents: Map<string, { value?: unknown }> };
  };
  return () =>
    [...cache.documents.values()].flatMap(({ value }) => value ?? []);
};

const isOwn = (client: unknown) =>
  typeof (client as { filesOf?: unknown } | undefined)?.filesOf === "function";

it("works on the server in a Connect that keeps copies", () => {
  open();
  expect(isOwn(seen.client)).toBe(true);
  expect(isOwn(seen.full)).toBe(true);
  expect(isOwn(getFullReactorClient())).toBe(true);
});

it("works on the server in a Connect without copies", () => {
  connect = fakeConnect({
    reactorClient: { ...connects("remote"), describeRouting: () => undefined },
  });
  open();
  expect(isOwn(seen.client)).toBe(true);
});

it("leaves the desktop's client and a Switchboard's own page as they are", () => {
  connect = fakeConnect({
    reactorClient: connects("desktop"),
    fullReactorClient: connects("desktop"),
  });
  open();
  expect(seen.client).toMatchObject({ name: "desktop" });
  expect(seen.full).toMatchObject({ name: "desktop" });
  expect(openClient()).toBeUndefined();
  expect(server.requests).toEqual([]);
});

it("gives Connect's client back when the drive is left", () => {
  const { unmount } = open();
  unmount();
  expect(getFullReactorClient()).toMatchObject({ name: "copy" });
});

it("opens a workspace with 100 issues in a handful of requests", async () => {
  fill(100);
  open();
  await waitFor(() => expect(titles()).toHaveLength(100));
  await settle();
  // 107 documents, 50 a request.
  expect(server.asked()).toEqual({
    GetDocumentOutgoingRelationshipEdges: 1,
    GetDocuments: 3,
  });
  expect(seen.data?.role).toBe("owner");
});

it("leaves out what the server withholds, and doesn't ask for it again", async () => {
  fill(60);
  server.withheld.add("issue-3").add("issue-41");
  open();
  await waitFor(() => expect(titles()).toHaveLength(58));
  expect(titles()).not.toContain("No 3");
  const asked = server.requests.length;
  expect(asked).toBe(3);

  // A change of one's own, and everything rendered again.
  await act(async () => {
    const client = getFullReactorClient()!;
    await client.write.execute("issue-1", "main", [setTitle("New")]);
  });
  await settle();
  expect(titles()).toContain("New");
  expect(
    server.requests
      .slice(asked)
      .flatMap(({ variables }) => Object.values(variables)),
  ).not.toContain("issue-3");
  expect(server.asked().GetDocumentOutgoingRelationshipEdges).toBe(1);
});

it("waits for the connection when there is none at first", async () => {
  vi.useFakeTimers();
  try {
    fill(3);
    server.offline = true;
    open();
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(seen.data).toBeUndefined();
    server.offline = false;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(titles()).toHaveLength(3);
  } finally {
    vi.useRealTimers();
  }
});

it("shows another person nothing of what the one before read", async () => {
  fill(5);
  open();
  await waitFor(() => expect(titles()).toHaveLength(5));
  const before = openClient()!;

  let answer = () => {};
  server.before = () => new Promise((resolve) => (answer = resolve));
  act(() => connect.renown.signIn(BOB));
  expect(titles()).toEqual([]);
  // Whoever still holds the client of the one before writes nothing with it.
  await expect(
    before.write.execute("issue-1", "main", [setTitle("Not mine")]),
  ).rejects.toThrow();
  expect(server.asked().MutateDocumentAsync).toBeUndefined();

  server.before = () => undefined;
  answer();
  await waitFor(() => expect(titles()).toHaveLength(5));
});

it("throws away what was on its way for the person before", async () => {
  fill(5);
  let answer = () => {};
  server.before = ({ name }) =>
    name === "GetDocuments"
      ? new Promise((resolve) => (answer = resolve))
      : undefined;
  open();
  await waitFor(() => expect(server.asked().GetDocuments).toBe(1));
  const before = held();
  act(() => connect.renown.signIn(undefined));
  answer();
  await settle();
  expect(seen.data).toBeUndefined();
  expect(before()).toEqual([]);
  // Nobody is signed in: nothing more is asked.
  expect(server.asked().GetDocuments).toBe(1);
});

it("forgets what it read when the person leaves while another app is open", async () => {
  fill(5);
  const { unmount } = open();
  await waitFor(() => expect(titles()).toHaveLength(5));
  const left = held();
  unmount();
  expect(left()).toHaveLength(7 + 5);
  connect.renown.signIn(undefined);
  expect(left()).toEqual([]);
});

it("has the person sign what it makes, and puts it into the drive", async () => {
  const { space } = fill(1);
  open();
  await waitFor(() => expect(titles()).toHaveLength(1));
  const id = await act(() =>
    createPlan({
      driveId: DRIVE,
      workspace: space.state.global,
      issueId: "issue-0",
      title: "The plan",
    }),
  );
  const { operations } = server.stored.get(id)!;
  expect(operations.map(({ action }) => action.type)).toEqual([
    "CREATE_DOCUMENT",
    "UPGRADE_DOCUMENT",
    "ADD_RELATIONSHIP",
    "INIT_PLAN",
  ]);
  for (const { action } of operations)
    expect(action.context?.signer).toMatchObject({
      user: { address: ALICE },
      signatures: [expect.stringContaining(ALICE)],
    });
  await waitFor(() => expect(seen.data?.plans).toHaveLength(1));
});

it("shows another drive as Connect holds it, with the one account of the app", () => {
  open(
    <OtherDrive>
      <Screen />
    </OtherDrive>,
  );
  expect(seen.client).toMatchObject({ name: "copy" });
  expect(seen.full).toMatchObject({ name: "copy" });
  expect(isOwn(seen.account)).toBe(true);
});

it("passes on what Connect sets later", async () => {
  const Drives = () => (
    <p>
      {useDrives()
        ?.map((drive) => drive.header.id)
        .join()}
    </p>
  );
  open(<Drives />);
  const added = [{ header: { id: "drive-2" } }];
  act(() => {
    Reflect.set(connect.store, "drives", added);
  });
  await screen.findByText("drive-2");
});

it("gives new documents a policy only where the server decides by one", async () => {
  open();
  const client = getFullReactorClient()!;
  const policyOn = async () => {
    const draft: { state: { auth?: string } } = { state: {} };
    await attachPolicy(client, draft, "the policy");
    return draft.state.auth;
  };
  const serverInfo = vi.spyOn(api, "serverInfo");
  // Without an answer nothing is made: a policy on a server without them would
  // hide the document from the members.
  serverInfo.mockRejectedValueOnce(new Error("no connection"));
  await expect(policyOn()).rejects.toThrow("no connection");
  const info = await new FakeIndexApi().serverInfo();
  serverInfo.mockResolvedValue({ ...info, trustedTeamMode: true });
  expect(await policyOn()).toBeUndefined();
  expect(await policyOn()).toBeUndefined();
  expect(serverInfo).toHaveBeenCalledTimes(2);

  forgetRead();
  cleanup();
  serverInfo.mockResolvedValue({ ...info, trustedTeamMode: false });
  open();
  const other = getFullReactorClient()!;
  const draft: { state: { auth?: string } } = { state: {} };
  await attachPolicy(other, draft, "the policy");
  expect(draft.state.auth).toBe("the policy");
});

it("adds a saved view to the drive, and lists it", async () => {
  fill(1);
  open();
  await waitFor(() => expect(titles()).toHaveLength(1));
  const added = await act(() => addDocument(DRIVE, "Mine", "issueyard/view"));
  expect(server.children.get(DRIVE)).toContain(added.id);
  await waitFor(() => expect(held()()).toHaveLength(9));
});

const setTitle = (title: string) => ({
  id: crypto.randomUUID(),
  type: "SET_TITLE",
  scope: "global",
  timestampUtcMs: "2026-12-30T10:00:00.000Z",
  input: { title, at: "2026-12-30T10:00:00.000Z" },
});
