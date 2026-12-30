// @vitest-environment happy-dom
// What somebody else changes shows by itself, in few requests, and what is on
// the screen stays there meanwhile.
import { act, screen, waitFor } from "@testing-library/react";
import { Suspense, useLayoutEffect, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { View } from "document-models/view";
import { Account } from "document-models/account";
import { ALICE, issue } from "../screens/testing/documents.js";
import type { FakeIndexApi } from "../screens/testing/fake-index-api.js";
import type { FakeSwitchboard } from "../screens/testing/fake-switchboard.js";
import {
  DRIVE,
  OnServer,
  settle,
  setTitle,
} from "../screens/testing/on-server.js";
import { resetAccountSession, useAccount } from "./account.js";
import { COMPARE_MS } from "./connect-client.js";
import type { ChangeBatch } from "./index-api.js";
import { getFullReactorClient, useDocumentById } from "./reactor.js";
import {
  useDocuments,
  useDriveFiles,
  type IssueDocument,
} from "./workspace.js";

let here: OnServer;
let server: FakeSwitchboard;
let api: FakeIndexApi;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  here = new OnServer();
  ({ server, api } = here);
});
afterEach(() => {
  here.close();
  resetAccountSession();
  vi.useRealTimers();
});

/** Opens a workspace with `count` issues and forgets what that asked for. */
async function opened(count: number) {
  const filled = here.fill(count);
  here.open();
  await waitFor(() => expect(here.titles()).toHaveLength(count));
  await settle();
  server.requests = [];
  return filled;
}

const issues = (...ids: string[]): ChangeBatch => ({
  cursor: "1",
  changes: ids.map((id) => ({ kind: "ISSUE", id, projectId: null })),
  reset: false,
});
const RESET: ChangeBatch = { cursor: "1", changes: [], reset: true };
const push = (batch: ChangeBatch) => act(() => api.push(batch));
const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

it("shows somebody else's change after one request", async () => {
  await opened(60);
  server.apply("issue-7", [setTitle("From Bob")]);
  await push(issues("issue-7"));
  await waitFor(() => expect(here.titles()).toContain("From Bob"));
  await settle();
  expect(server.asked()).toEqual({ GetDocuments: 1 });
  expect(here.blanks).toBe(0);
});

it("steps to another issue without asking or waiting", async () => {
  let step = (_id: string) => {};
  const Page = () => {
    const [id, setId] = useState("issue-1");
    const isListed = useDriveFiles(DRIVE) !== undefined;
    const [document] = useDocumentById(isListed ? id : undefined);
    useLayoutEffect(() => void (step = setId), []);
    return (
      <h1>{(document as IssueDocument | undefined)?.state.global.title}</h1>
    );
  };
  here.fill(3);
  here.open(
    <Suspense fallback={<here.Waiting />}>
      <here.Screen />
      <Page />
    </Suspense>,
  );
  await screen.findByText("No 1");
  await settle();
  server.requests = [];
  act(() => step("issue-2"));
  expect(screen.getByRole("heading").textContent).toBe("No 2");
  expect(server.requests).toEqual([]);
  expect(here.blanks).toBe(0);
});

it("reads a burst of changes in two requests", async () => {
  await opened(30);
  for (let i = 0; i < 20; i++) {
    server.apply(`issue-${i}`, [setTitle(`New ${i}`)]);
    await push(issues(`issue-${i}`));
  }
  await later(600);
  expect(here.titles().filter((one) => one.startsWith("New"))).toHaveLength(20);
  expect(server.asked()).toEqual({ GetDocuments: 2 });
});

it("shows an issue somebody else made", async () => {
  const { web } = await opened(3);
  server.put(
    issue({ id: "issue-new", projectId: web.header.id, title: "Brand new" }),
    DRIVE,
  );
  await push(issues("issue-new"));
  await waitFor(() => expect(here.titles()).toContain("Brand new"));
  expect(server.asked()).toEqual({
    GetDocumentOutgoingRelationshipEdges: 1,
    GetDocuments: 1,
  });
  expect(here.blanks).toBe(0);
});

it("takes away an issue that was made private, and asks for it no more", async () => {
  await opened(3);
  server.withheld.add("issue-1");
  await push(issues("issue-1"));
  await waitFor(() => expect(here.titles()).toEqual(["No 0", "No 2"]));
  server.requests = [];
  await push(issues("issue-2"));
  await later(2 * COMPARE_MS);
  expect(
    server.requests.flatMap(({ variables }) => Object.values(variables)),
  ).not.toContain("issue-1");

  // It comes back once it may be read again.
  server.withheld.clear();
  await push(issues("issue-1"));
  await waitFor(() => expect(here.titles()).toHaveLength(3));
  expect(here.blanks).toBe(0);
});

it("leaves the screen as it is when the whole workspace is refused", async () => {
  await opened(3);
  for (const id of server.stored.keys()) server.withheld.add(id);
  await push(RESET);
  await later(1000);
  expect(here.titles()).toHaveLength(3);
  server.requests = [];
  await later(5 * COMPARE_MS);
  expect(server.requests).toEqual([]);
  expect(here.blanks).toBe(0);
});

it("finds what it missed by comparing revisions", async () => {
  await opened(100);
  server.apply("issue-3", [setTitle("While asleep")]);
  await push(RESET);
  await waitFor(() => expect(here.titles()).toContain("While asleep"));
  await settle();
  expect(server.asked()).toEqual({
    WhatIsNewer: 3,
    GetDocuments: 1,
    GetDocumentOutgoingRelationshipEdges: 1,
  });
});

it("finds a view that somebody else changed, within a minute", async () => {
  server.put(View.utils.createDocument() as never, DRIVE, "view-1");
  const shown: { name?: string } = {};
  const ViewName = () => {
    const [view] = useDocuments(useDriveFiles(DRIVE) ? ["view-1"] : null);
    const state = view?.state as { global?: { name: string } } | undefined;
    useLayoutEffect(() => void (shown.name = state?.global?.name));
    return null;
  };
  here.fill(80);
  here.open(
    <>
      <here.Screen />
      <ViewName />
    </>,
  );
  await waitFor(() => expect(shown.name).toBe(""));
  await waitFor(() => expect(here.titles()).toHaveLength(80));
  await later(COMPARE_MS);
  server.requests = [];
  server.apply("view-1", [
    View.actions.setViewName({
      name: "Bob's",
      at: "2026-12-30T11:00:00.000Z",
    }),
  ]);
  await later(COMPARE_MS);
  expect(shown.name).toBe("Bob's");
  // The rosters and the view: the feed names the others.
  expect(server.asked()).toEqual({
    WhatIsNewer: 1,
    GetDocuments: 1,
    GetDocumentOutgoingRelationshipEdges: 1,
  });
});

it("asks nothing while nobody sees the page, and catches up after", async () => {
  await opened(3);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  await later(10 * COMPARE_MS);
  expect(server.requests).toEqual([]);
  server.apply("issue-0", [setTitle("Meanwhile")]);
  hidden.mockRestore();
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  await waitFor(() => expect(here.titles()).toContain("Meanwhile"));
});

it("stops with the drive, and catches up when it opens again", async () => {
  await opened(3);
  here.leave();
  server.requests = [];
  api.push(issues("issue-0"));
  await later(3 * COMPARE_MS);
  expect(server.requests).toEqual([]);

  server.apply("issue-0", [setTitle("While away")]);
  here.open();
  // What was held shows at once.
  await waitFor(() => expect(here.titles()).toHaveLength(3));
  await waitFor(() => expect(here.titles()).toContain("While away"));
});

it("goes on after a change it couldn't read", async () => {
  await opened(3);
  server.offline = true;
  server.apply("issue-0", [setTitle("Lost at first")]);
  await push(issues("issue-0"));
  await later(1000);
  expect(here.titles()).toHaveLength(3);
  server.offline = false;
  await later(COMPARE_MS);
  await waitFor(() => expect(here.titles()).toContain("Lost at first"));
});

it("reads the account once, and shows its changes", async () => {
  const account = Account.utils.createDocument();
  account.state.global.address = ALICE;
  server.put(account as never, undefined, "account-1");
  const shown: { account?: ReturnType<typeof useAccount> } = {};
  const Name = () => {
    const account = useAccount();
    useLayoutEffect(() => void (shown.account = account));
    return null;
  };
  here.fill(1);
  here.open(
    <>
      <here.Screen />
      <Name />
    </>,
  );
  await waitFor(() => expect(shown.account?.status).toBe("ready"));
  await act(async () => {
    await getFullReactorClient()!.write.execute("account-1", "main", [
      Account.actions.setPreference({
        key: "issue.openMode",
        scope: null,
        itemId: null,
        value: '"page"',
        at: "2026-12-30T11:00:00.000Z",
      }),
    ]);
  });
  await waitFor(() =>
    expect(shown.account).toMatchObject({
      preferences: { "issue.openMode": "page" },
    }),
  );
  expect(server.asked().FindDocuments).toBe(1);
});
