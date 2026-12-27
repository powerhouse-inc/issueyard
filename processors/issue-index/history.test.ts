// What a pass over the documents does with one that can't be told in full.
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { OperationWithContext } from "document-model";
import { afterEach, expect, it } from "vitest";
import { documents } from "../../tests/harness/operations/documents.js";
import { catchUp, History, type HistorySource } from "./history.js";
import { IssueIndex } from "./processor.js";
import type { DB } from "./schema.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

async function setup(entries: OperationWithContext[], read = () => {}) {
  const docs = documents();
  db = createTestRelationalDb();
  const namespace = IssueIndex.getNamespace("any");
  const store = await db.createNamespace<DB>(namespace);
  const operations = entries.map((entry, index) => ({
    ...entry.operation,
    index,
  }));
  const last = entries.at(-1)!;
  const document = {
    header: {
      id: last.context.documentId,
      documentType: last.context.documentType,
      revision: { global: operations.length },
    },
    state: JSON.parse(last.context.resultingState!) as { global: unknown },
  };
  const source: HistorySource = {
    get: () => Promise.resolve(document),
    find: ({ type }) =>
      Promise.resolve({
        results: type === document.header.documentType ? [document] : [],
      }),
    getOperations: (_id, view) => {
      read();
      return Promise.resolve({
        results: view?.scopes?.[0] === "global" ? operations : [],
      });
    },
  };
  const history = new History(store, source);
  const index = new IssueIndex(
    namespace,
    {},
    store,
    "drive-w1",
    docs.resolver,
    history,
  );
  await index.initAndUpgrade();
  await new IssueIndex(
    namespace,
    {},
    store,
    "drive-w1",
    docs.resolver,
  ).onOperations([docs.initWorkspace(), docs.initProject("p1", "IY")]);
  const run = () =>
    catchUp(store, source, () => Promise.resolve(document as never), index);
  const issue = () => store.selectFrom("issues").selectAll().executeTakeFirst();
  return { store, index, history, run, issue };
}

it("lists an issue whose earlier states can't be told by its present one", async () => {
  const docs = documents();
  // The fixture's operations don't lead to its state, so the replay fails.
  const { run, issue } = await setup([
    docs.initIssue("t1", "p1"),
    docs.issueOp("t1", "SET_TITLE", (s) => (s.title = "Renamed")),
  ]);
  await run();
  expect(await issue()).toMatchObject({
    title: "Renamed",
    head_operation_index: 1,
    filled_head: 1,
  });
});

it("reports a history it couldn't read and leaves the row to the next pass", async () => {
  const docs = documents();
  let failing = true;
  const { run, issue } = await setup([docs.initIssue("t1", "p1")], () => {
    if (failing) throw new Error("no connection");
  });
  await expect(run()).rejects.toThrow("no connection");
  expect(await issue()).toBeUndefined();
  failing = false;
  await run();
  expect(await issue()).toMatchObject({ id: "t1", head_operation_index: 0 });
});

it("lists an issue that was once in a project that is gone", async () => {
  const docs = documents();
  const { index, history, issue } = await setup([docs.initIssue("t1", "p1")]);
  const gone = docs.initIssue("t1", "gone");
  const moved = docs.issueOp("t1", "MOVE_TO_PROJECT", (s) => {
    s.projectId = "p1";
  });
  history.missing = () => Promise.resolve([gone, moved]);
  await index.bringUpToDate("t1", "issueyard/issue");
  expect(await issue()).toMatchObject({ id: "t1", project_id: "p1" });
});

it("asks for a pass after a delivery that failed", async () => {
  const docs = documents();
  const { index } = await setup([docs.initIssue("t1", "p1")]);
  let asked = 0;
  index.retry = () => (asked += 1);
  await index.onOperations([docs.initIssue("t2", "gone")]);
  expect(asked).toBe(1);
});
