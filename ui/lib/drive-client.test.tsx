// @vitest-environment happy-dom
// Issueyard on the Switchboard: what it asks for, for whom, and when Connect's
// copy of the drive is used instead. The client is the real one, over a
// Switchboard that answers from memory.
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { useDrives } from "@powerhousedao/reactor-browser";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPlan } from "../screens/plan/create.js";
import { ALICE, BOB } from "../screens/testing/documents.js";
import { fakeConnect } from "../screens/testing/fake-connect.js";
import { FakeIndexApi } from "../screens/testing/fake-index-api.js";
import type { FakeSwitchboard } from "../screens/testing/fake-switchboard.js";
import {
  connects,
  DRIVE,
  OnServer,
  settle,
  setTitle,
} from "../screens/testing/on-server.js";
import { attachPolicy } from "./document-policy.js";
import { forgetRead, OtherDrive } from "./drive-client.js";
import { openClient } from "./open-client.js";
import { addDocument, getFullReactorClient } from "./reactor.js";

let here: OnServer;
let server: FakeSwitchboard;
let connect: ReturnType<typeof fakeConnect>;
let api: FakeIndexApi;
const open = (children?: ReactNode) => here.open(children);
const titles = () => here.titles();

beforeEach(() => {
  here = new OnServer();
  ({ server, connect, api } = here);
});
afterEach(() => here.close());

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
  expect(isOwn(here.seen.client)).toBe(true);
  expect(isOwn(here.seen.full)).toBe(true);
  expect(isOwn(getFullReactorClient())).toBe(true);
});

it("works on the server in a Connect without copies", () => {
  connect = fakeConnect({
    reactorClient: { ...connects("remote"), describeRouting: () => undefined },
  });
  open();
  expect(isOwn(here.seen.client)).toBe(true);
});

it("leaves the desktop's client and a Switchboard's own page as they are", () => {
  connect = fakeConnect({
    reactorClient: connects("desktop"),
    fullReactorClient: connects("desktop"),
  });
  open();
  expect(here.seen.client).toMatchObject({ name: "desktop" });
  expect(here.seen.full).toMatchObject({ name: "desktop" });
  expect(openClient()).toBeUndefined();
  expect(server.requests).toEqual([]);
});

it("gives Connect's client back when the drive is left", () => {
  const { unmount } = open();
  unmount();
  expect(getFullReactorClient()).toMatchObject({ name: "copy" });
});

it("opens a workspace with 100 issues in a handful of requests", async () => {
  here.fill(100);
  open();
  await waitFor(() => expect(titles()).toHaveLength(100));
  await settle();
  // 107 documents, 50 a request.
  expect(server.asked()).toEqual({
    GetDocumentOutgoingRelationshipEdges: 1,
    GetDocuments: 3,
  });
  expect(here.seen.data?.role).toBe("owner");
});

it("leaves out what the server withholds, and doesn't ask for it again", async () => {
  here.fill(60);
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
    here.fill(3);
    server.offline = true;
    open();
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(here.seen.data).toBeUndefined();
    server.offline = false;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(titles()).toHaveLength(3);
  } finally {
    vi.useRealTimers();
  }
});

it("shows another person nothing of what the one before read", async () => {
  here.fill(5);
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
  here.fill(5);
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
  expect(here.seen.data).toBeUndefined();
  expect(before()).toEqual([]);
  // Nobody is signed in: nothing more is asked.
  expect(server.asked().GetDocuments).toBe(1);
});

it("forgets what it read when the person leaves while another app is open", async () => {
  here.fill(5);
  const { unmount } = open();
  await waitFor(() => expect(titles()).toHaveLength(5));
  const left = held();
  unmount();
  expect(left()).toHaveLength(7 + 5);
  connect.renown.signIn(undefined);
  expect(left()).toEqual([]);
});

it("has the person sign what it makes, and puts it into the drive", async () => {
  const { space } = here.fill(1);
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
  await waitFor(() => expect(here.seen.data?.plans).toHaveLength(1));
});

it("shows another drive as Connect holds it, with the one account of the app", () => {
  open(
    <OtherDrive>
      <here.Screen />
    </OtherDrive>,
  );
  expect(here.seen.client).toMatchObject({ name: "copy" });
  expect(here.seen.full).toMatchObject({ name: "copy" });
  expect(isOwn(here.seen.account)).toBe(true);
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
  here.fill(1);
  open();
  await waitFor(() => expect(titles()).toHaveLength(1));
  const added = await act(() => addDocument(DRIVE, "Mine", "issueyard/view"));
  expect(server.children.get(DRIVE)).toContain(added.id);
  await waitFor(() => expect(held()()).toHaveLength(9));
});
