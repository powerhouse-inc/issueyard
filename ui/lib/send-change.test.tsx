// @vitest-environment happy-dom
// A change shows at once, arrives in the order it was made, and goes back when
// it is refused; also over a bad connection and while others change the same.
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useDocumentOperations } from "@powerhousedao/reactor-browser";
import { Issue } from "document-models/issue";
import { Suspense, useLayoutEffect, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CommentComposer } from "../screens/issue/comments.js";
import { journal } from "../screens/issue/journal.js";
import { useIssueEdit, type IssueScope } from "../screens/issue/scope.js";
import { undoStack } from "../screens/issue/undo.js";
import { ALICE, BOB, signed } from "../screens/testing/documents.js";
import type { FakeSwitchboard } from "../screens/testing/fake-switchboard.js";
import {
  DRIVE,
  OnServer,
  settle,
  setTitle,
} from "../screens/testing/on-server.js";
import { t } from "../strings/index.js";
import { getFullReactorClient, useDocumentById } from "./reactor.js";
import {
  useDriveFiles,
  type IssueAction,
  type IssueDocument,
  type IssueState,
} from "./workspace.js";

const ISSUE = "issue-0";
const AT = "2026-12-30T11:00:00.000Z";
let here: OnServer;
let server: FakeSwitchboard;

beforeEach(() => {
  here = new OnServer();
  ({ server } = here);
  localStorage.clear();
  undoStack.clear();
  journal.reset();
});
afterEach(() => {
  here.close();
  vi.useRealTimers();
});

const write = (...actions: IssueAction[]) =>
  getFullReactorClient()!.write.execute(ISSUE, "main", actions);
const comment = (body: string) =>
  Issue.actions.addComment({ id: body, body, internal: false, at: AT });
const shown = () =>
  here.seen.data?.issues.find((one) => one.header.id === ISSUE)?.state.global;
const bodies = (state: IssueState | undefined) =>
  state?.comments.map((one) => one.body) ?? [];

async function opened(children?: ReactNode) {
  here.fill(3);
  here.open(
    <>
      <Suspense fallback={<here.Waiting />}>
        <here.Screen />
      </Suspense>
      {children}
    </>,
  );
  await waitFor(() => expect(here.titles()).toHaveLength(3));
  await settle();
  server.requests = [];
}

/** Holds back the answers to `name` until the returned function is called. */
function hold(name: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const before = server.before;
  server.before = (request) => (request.name === name ? held : before(request));
  return release;
}

/** Loses the first `times` answers to `name`, each after it was worked on. */
function lose(name: string, times: number) {
  const { fetch } = server;
  vi.stubGlobal("fetch", async (url: unknown, init: { body: string }) => {
    const answer = await fetch(url, init);
    if (times > 0 && init.body.includes(`${name}(`)) {
      times--;
      throw new TypeError("Failed to fetch");
    }
    return answer;
  });
}

it("shows a comment before the server has it, with who wrote it", async () => {
  await opened();
  const release = hold("MutateDocumentAsync");
  let done: Promise<unknown> = Promise.resolve();
  act(() => void (done = write(comment("Hello"))));
  await settle();
  expect(shown()?.comments).toMatchObject([
    { body: "Hello", author: { address: ALICE } },
  ]);
  expect(bodies(server.state(ISSUE))).toEqual([]);
  release();
  await act(() => done);
  expect(shown()).toEqual(server.state(ISSUE));
  expect(bodies(shown())).toEqual(["Hello"]);
  expect(here.blanks).toBe(0);
});

it("asks four things for a comment, and reads its history once", async () => {
  const History = () => {
    useDocumentOperations(ISSUE, "global");
    return null;
  };
  await opened(<History />);
  await act(() => write(comment("Hello")));
  await settle();
  expect(server.asked()).toEqual({
    GetDocument: 1,
    MutateDocumentAsync: 1,
    GetJobStatus: 1,
    GetDocumentAtConsistency: 1,
    GetDocumentOperations: 1,
  });
});

it("ends right when one in the middle is refused and somebody else writes too", async () => {
  await opened();
  let sent = 0;
  server.before = ({ name }) => {
    if (name !== "MutateDocumentAsync") return;
    // Bob is quicker each time.
    server.apply(ISSUE, [signed(comment(`Bob ${++sent}`), BOB)]);
  };
  const errors: Error[][] = [];
  const dispatched = (...actions: IssueAction[]) =>
    (
      here.seen.client as {
        dispatchTo: (
          id: string,
        ) => (
          actions: IssueAction[],
          onErrors: (errors: Error[]) => void,
        ) => void;
      }
    ).dispatchTo(ISSUE)(actions, (one) => errors.push(one));
  await act(async () => {
    dispatched(Issue.actions.setTitle({ title: "First", at: AT }));
    dispatched(Issue.actions.setTitle({ title: "", at: AT }));
    dispatched(comment("Mine"));
    dispatched(Issue.actions.setTitle({ title: "Last", at: AT }));
    await Promise.resolve();
  });
  // All that will hold is there from the start.
  await settle(0);
  expect(shown()?.title).toBe("Last");
  await waitFor(() => expect(sent).toBe(4));
  await waitFor(() => expect(shown()).toEqual(server.state(ISSUE)));
  await settle(100);
  expect(shown()).toEqual(server.state(ISSUE));
  expect(shown()?.title).toBe("Last");
  expect(bodies(shown()).sort()).toEqual([
    "Bob 1",
    "Bob 2",
    "Bob 3",
    "Bob 4",
    "Mine",
  ]);
  expect(errors).toHaveLength(1);
  // They arrived in the order they were made.
  const mine = server.stored
    .get(ISSUE)!
    .operations.filter(
      ({ action }) => action.context?.signer?.user.address === ALICE,
    );
  expect(mine.map(({ action }) => action.input)).toMatchObject([
    { title: "First" },
    { title: "" },
    { body: "Mine" },
    { title: "Last" },
  ]);
});

it("keeps somebody else's change that is read while one's own is on its way", async () => {
  await opened();
  const release = hold("GetJobStatus");
  let done: Promise<unknown> = Promise.resolve();
  act(() => void (done = write(comment("Mine"))));
  await waitFor(() => expect(server.asked().GetJobStatus).toBe(1));
  server.apply(ISSUE, [signed(comment("Bob's"), BOB)]);
  act(() =>
    here.api.push({
      cursor: "1",
      changes: [{ kind: "ISSUE", id: ISSUE, projectId: null }],
      reset: false,
    }),
  );
  await waitFor(() => expect(server.asked().GetDocuments).toBe(1));
  await settle();
  // Once, though what was read has it as well.
  expect(bodies(shown())).toEqual(["Mine"]);
  release();
  await act(() => done);
  expect(bodies(shown())).toEqual(["Mine", "Bob's"]);
});

it("takes a change back that can't be sent, and says why", async () => {
  await opened();
  server.offline = true;
  let failed: unknown;
  await act(() =>
    write(setTitle("Lost") as never).catch((error: unknown) => {
      failed = error;
    }),
  );
  expect(failed).toMatchObject({ code: "NETWORK" });
  await settle();
  expect(shown()?.title).toBe("No 0");
  server.offline = false;
  await act(() => write(setTitle("Again") as never));
  expect(shown()?.title).toBe("Again");
});

it("waits for a change the server has taken when the connection is cut", async () => {
  await opened();
  server.before = ({ name }) => {
    if (name !== "GetJobStatus" || server.asked().GetJobStatus > 1) return;
    server.offline = true;
    setTimeout(() => (server.offline = false), 1500);
  };
  await act(() => write(comment("Once")));
  expect(bodies(shown())).toEqual(["Once"]);
  expect(server.asked().MutateDocumentAsync).toBe(1);
  expect(bodies(server.state(ISSUE))).toEqual(["Once"]);
});

it("sees that a change arrived when only the answer was lost", async () => {
  await opened();
  lose("MutateDocumentAsync", 1);
  await act(() => write(comment("Once")));
  await settle();
  expect(bodies(shown())).toEqual(["Once"]);
  expect(server.asked().MutateDocumentAsync).toBe(1);
});

it("doesn't call a change lost when only reading it back fails", async () => {
  await opened();
  lose("GetDocumentAtConsistency", 9);
  await act(() => write(comment("Once")));
  await settle();
  expect(bodies(shown())).toEqual(["Once"]);
});

it("sends nothing that waits once the person is gone", async () => {
  await opened();
  const release = hold("MutateDocumentAsync");
  const results: Promise<unknown>[] = [];
  act(() => {
    for (const title of ["One", "Two"])
      results.push(write(setTitle(title) as never).catch(() => "not sent"));
  });
  await waitFor(() => expect(server.asked().MutateDocumentAsync).toBe(1));
  act(() => here.connect.renown.signIn(BOB));
  release();
  expect((await Promise.all(results))[1]).toBe("not sent");
  expect(server.asked().MutateDocumentAsync).toBe(1);
});

/** An issue on the screen, with what its controls use to change it. */
function editing() {
  const now: {
    edit?: ReturnType<typeof useIssueEdit>;
  } = {};
  const Editing = () => {
    const isListed = useDriveFiles(DRIVE) !== undefined;
    const [issue, dispatch] = useDocumentById(isListed ? ISSUE : undefined);
    return issue && <Edited issue={issue as IssueDocument} {...{ dispatch }} />;
  };
  const Edited = (props: Pick<IssueScope, "issue" | "dispatch">) => {
    const scope = { ...props, role: "owner", me: ALICE } as IssueScope;
    const edit = useIssueEdit(scope);
    useLayoutEffect(() => void (now.edit = edit));
    return <CommentComposer scope={scope} edit={edit} />;
  };
  return { now, Editing };
}

it("undoes the last change, but not over somebody else's", async () => {
  const { now, Editing } = editing();
  await opened(<Editing />);
  const change = (title: string) =>
    act(() => now.edit!.edit(Issue.actions.setTitle({ title, at: AT })));
  await change("One");
  await change("Two");
  expect(now.edit!.canUndo).toBe(true);
  await act(() => now.edit!.undo());
  expect(shown()?.title).toBe("One");
  await act(() => now.edit!.undo());
  expect(shown()?.title).toBe("No 0");
  expect(shown()).toEqual(server.state(ISSUE));

  // Bob's change comes right after, and is read back together with one's own.
  server.before = ({ name }) => {
    if (name === "GetDocumentAtConsistency")
      server.apply(ISSUE, [signed(comment("Bob"), BOB)]);
  };
  await change("Three");
  await settle();
  expect(bodies(shown())).toEqual(["Bob"]);
  expect(now.edit!.undoBlocked).toBe(true);
  expect(await act(() => now.edit!.undo())).toBe(false);
  expect(shown()?.title).toBe("Three");
});

it("undoes a change that is still on its way", async () => {
  const { now, Editing } = editing();
  await opened(<Editing />);
  const release = hold("MutateDocumentAsync");
  let done: Promise<unknown> = Promise.resolve();
  act(() => {
    done = now.edit!.edit(Issue.actions.setTitle({ title: "Quick", at: AT }));
  });
  await settle();
  expect(shown()?.title).toBe("Quick");
  act(() => void now.edit!.undo());
  release();
  await act(() => done);
  await waitFor(() => expect(shown()?.title).toBe("No 0"));
});

it("lists a change that the document refused", async () => {
  const { now, Editing } = editing();
  await opened(<Editing />);
  const refused = Issue.actions.setTitle({ title: "", at: AT });
  await act(() => now.edit!.edit(refused).catch(() => undefined));
  expect(journal.unapplied(ISSUE)).toMatchObject([{ actionId: refused.id }]);
});

it("sends one comment for a double click, and gives it back when it fails", async () => {
  const { Editing } = editing();
  await opened(<Editing />);
  const release = hold("MutateDocumentAsync");
  const box = screen.getByLabelText(t("issue.comment.label"));
  fireEvent.change(box, { target: { value: "Only once" } });
  const send = screen.getByRole("button", {
    name: t("issue.comment.send"),
  });
  fireEvent.click(send);
  fireEvent.click(send);
  await settle();
  expect(bodies(shown())).toEqual(["Only once"]);
  release();
  await waitFor(() =>
    expect(bodies(server.state(ISSUE))).toEqual(["Only once"]),
  );
  await settle(100);
  expect(server.asked().MutateDocumentAsync).toBe(1);

  server.offline = true;
  fireEvent.change(box, { target: { value: "Kept" } });
  fireEvent.click(send);
  await waitFor(() => expect(box).toHaveProperty("value", "Kept"));
  expect(bodies(shown())).toEqual(["Only once"]);
});
