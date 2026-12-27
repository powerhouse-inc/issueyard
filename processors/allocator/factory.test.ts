// The allocator's start on a server that lost its tables and can't read its
// documents yet.
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, expect, it, vi } from "vitest";
import { BOT_KEY } from "../../tests/harness/operations/fixtures.js";
import { allocatorFactoryBuilder, reserveNumbers } from "./factory.js";
import type { Allocator } from "./processor.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  await db?.destroy();
  db = undefined;
});

const DOCUMENTS = {
  "issueyard/workspace": {
    id: "w",
    global: { slug: "w", switchboard: { appKey: BOT_KEY } },
  },
  "issueyard/project": {
    id: "p",
    global: { workspaceId: "w", key: "P", numberFloor: 0 },
  },
  "issueyard/issue": { id: "seven", global: { projectId: "p", number: 7 } },
} as Record<string, { id: string; global: unknown } | undefined>;

it("starts at once, gives no number before the counters are back, and gets them back by itself", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  db = createTestRelationalDb();
  const document = (documentType: string) => {
    const found = DOCUMENTS[documentType];
    return found
      ? [{ header: { id: found.id, documentType }, state: found }]
      : [];
  };
  let failing = true;
  const module = {
    relationalDb: db,
    processorApp: "switchboard",
    dispatch: { execute: () => Promise.resolve({ id: "", status: "" }) },
    host: { key: BOT_KEY, address: null },
    getReadModel: () => ({
      get: () => Promise.reject(new Error("no connection")),
    }),
    read: {
      find: ({ type }: { type: string }) =>
        failing
          ? Promise.reject(new Error("no connection"))
          : Promise.resolve({ results: document(type) }),
      // One issue's operations stay unreadable; the numbers don't need them.
      getOperations: () => Promise.reject(new Error("broken")),
    },
  };
  const factory = await allocatorFactoryBuilder(module as never);
  const [record] = await factory({ id: "d" } as never);
  const given = reserveNumbers("p", ["next"]);
  let settled = false;
  void given.then(() => (settled = true));
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(settled).toBe(false);
  failing = false;
  expect(await given).toEqual([8]);

  // A delivery it can't handle doesn't throw: the host would stop it.
  const allocator = record.processor as Allocator;
  const retry = vi.fn();
  allocator.retry = retry;
  await allocator.onOperations([
    {
      operation: { index: 0, action: { type: "INIT_ISSUE" } },
      context: {
        documentId: "x",
        documentType: "issueyard/issue",
        scope: "global",
      },
    } as never,
  ]);
  expect(retry).toHaveBeenCalledOnce();
}, 30_000);
