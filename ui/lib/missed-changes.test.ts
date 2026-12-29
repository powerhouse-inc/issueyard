import type { Operation } from "document-model";
import { expect, it, vi } from "vitest";
import {
  loadMissedChanges,
  received,
  type Ask,
  type SyncedReactor,
} from "./missed-changes.js";

type Copy = Record<string, Record<string, string[]>>;

const operation = (id: string, index: number, scope: string) => ({
  id: `op-${id}`,
  index,
  skip: 0,
  hash: "",
  timestampUtcMs: "2026-12-29T10:00:00.000Z",
  error: null,
  deniedReason: null,
  action: {
    id,
    type: "X",
    timestampUtcMs: "2026-12-29T10:00:00.000Z",
    input: {},
    scope,
    context: { signer: { signatures: ["a, b, c, d, e"] } },
  },
});

const revisions = (scopes: Record<string, string[]>) =>
  Object.fromEntries(
    Object.entries(scopes).map(([scope, ids]) => [scope, ids.length]),
  );

/** A Switchboard with `there` and a browser with `here`, which `load` adds to. */
function pair(there: Copy, here: Copy) {
  const listed = (id: string) => ({
    id,
    revisionsList: Object.entries(revisions(there[id])).map(
      ([scope, revision]) => ({ scope, revision }),
    ),
  });
  const asked: string[] = [];
  const ask = (async (query: string, variables: Record<string, unknown>) => {
    if (query.includes("IssueyardRevisions")) {
      asked.push("revisions");
      return {
        document: { document: listed("drive") },
        findDocuments: {
          items: Object.keys(there)
            .filter((id) => id !== "drive")
            .map(listed),
          hasNextPage: false,
          cursor: null,
        },
      };
    }
    const { filter, paging } = variables as {
      filter: { documentIdOrSlug: string; scopes: [string] };
      paging: { cursor: string | null };
    };
    const [scope] = filter.scopes;
    asked.push(`${filter.documentIdOrSlug}/${scope}`);
    // Two to a page, so that a longer history takes several.
    const from = Number(paging.cursor ?? 0);
    const all = there[filter.documentIdOrSlug][scope];
    return {
      documentOperations: {
        items: all
          .slice(from, from + 2)
          .map((id, i) => operation(id, from + i, scope)),
        hasNextPage: from + 2 < all.length,
        cursor: String(from + 2),
      },
    };
  }) as Ask;
  const loads: {
    id: string;
    scope: string;
    actions: string[];
    from: string;
  }[] = [];
  const reactor: Pick<SyncedReactor, "client" | "reactor"> = {
    client: {
      get: (id) =>
        here[id]
          ? Promise.resolve({ header: { revision: revisions(here[id]) } })
          : Promise.reject(new Error("not found")),
      getOperations: (id, { scopes }) =>
        here[id]
          ? Promise.resolve({
              results: (here[id][scopes[0]] ?? []).map(
                (action, i) =>
                  operation(action, i, scopes[0]) as unknown as Operation,
              ),
            })
          : Promise.reject(new Error("not found")),
      waitForJob: () => Promise.resolve({ status: "READ_READY" }),
    },
    reactor: {
      load: (id, _branch, operations, _signal, meta) => {
        const scope = operations[0].action.scope;
        const actions = operations.map(({ action }) => action.id);
        loads.push({ id, scope, actions, from: meta.sourceRemote });
        const copy = (here[id] ??= {});
        copy[scope] = [...(copy[scope] ?? []), ...actions];
        return Promise.resolve({ id: `job-${loads.length}` });
      },
    },
  };
  const unsent: { documentId: string }[] = [];
  const remote = {
    meta: { name: "the-switchboard", collectionId: { equals: () => true } },
    channel: {
      inbox: { items: [] },
      outbox: { items: unsent },
      getConnectionState: () => ({ state: "connected" }),
    },
  };
  const run = (pause = () => Promise.resolve()) =>
    loadMissedChanges({ driveId: "drive", remote, reactor, ask, pause });
  return { run, asked, loads, here, unsent };
}

const drive = { document: ["d1", "d2"], global: ["g1"] };

it("asks one question and loads nothing when this browser has everything", async () => {
  const there = { drive, issue: { document: ["c"], global: ["t"] } };
  const { run, asked, loads } = pair(there, structuredClone(there));
  const pause = vi.fn(() => Promise.resolve());
  expect(await run(pause)).toBe(0);
  expect(asked).toEqual(["revisions"]);
  expect(loads).toEqual([]);
  expect(pause).not.toHaveBeenCalled();
});

it("loads a document that is missing, its creation first, and the rest of one that is half here", async () => {
  const { run, loads, here } = pair(
    {
      drive,
      missing: { global: ["t1", "t2", "t3"], document: ["c1", "c2"] },
      half: { document: ["c3"], global: ["t4", "t5"], local: [] },
      whole: { document: ["c4"], global: ["t6"] },
    },
    {
      drive: { ...drive },
      half: { document: ["c3"], global: ["t4"] },
      whole: { document: ["c4"], global: ["t6"] },
    },
  );
  expect(await run()).toBe(6);
  const from = "the-switchboard";
  expect(loads).toEqual([
    { id: "missing", scope: "document", actions: ["c1", "c2"], from },
    { id: "missing", scope: "global", actions: ["t1", "t2", "t3"], from },
    { id: "half", scope: "global", actions: ["t5"], from },
  ]);
  expect(here.missing.global).toEqual(["t1", "t2", "t3"]);
});

it("leaves to the sync what it brings in the meantime", async () => {
  const { run, loads, here } = pair(
    { drive, issue: { document: ["c"], global: ["t"] } },
    { drive: { ...drive } },
  );
  const loaded = await run(() => {
    here.issue = { document: ["c"], global: ["t"] };
    return Promise.resolve();
  });
  expect(loaded).toBe(0);
  expect(loads).toEqual([]);
});

it("waits as long as a slow sync still brings something, and then loads only what stays away", async () => {
  const there = {
    drive,
    first: { document: ["c1"], global: ["t1"] },
    second: { document: ["c2"], global: ["t2"] },
    lost: { document: ["c3"], global: ["t3"] },
  };
  const { run, loads, here } = pair(there, { drive: { ...drive } });
  let pauses = 0;
  const loaded = await run(() => {
    pauses += 1;
    if (pauses === 1) here.first = structuredClone(there.first);
    if (pauses === 2) here.second = structuredClone(there.second);
    return Promise.resolve();
  });
  expect(loads.map(({ id }) => id)).toEqual(["lost", "lost"]);
  expect(loaded).toBe(2);
  expect(pauses).toBe(3);
});

it("leaves a document alone that has changes on their way to the Switchboard", async () => {
  const { run, loads, unsent } = pair(
    { drive, issue: { document: ["c"], global: ["t", "u"] } },
    { drive: { ...drive }, issue: { document: ["c"], global: ["mine"] } },
  );
  unsent.push({ documentId: "issue" });
  expect(await run()).toBe(0);
  expect(loads).toEqual([]);
});

it("hands an operation on as the sync does", () => {
  const sent = operation("a", 0, "global");
  const got = received(sent);
  expect("error" in got).toBe(false);
  expect("deniedReason" in got).toBe(false);
  expect(got.action.context?.signer?.signatures).toEqual([
    ["a", "b", "c", "d", "e"],
  ]);
  expect(
    received({
      ...sent,
      error: "refused",
      action: { ...sent.action, context: null },
    }),
  ).toMatchObject({ error: "refused" });
});
