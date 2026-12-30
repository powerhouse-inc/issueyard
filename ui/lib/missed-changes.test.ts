// @vitest-environment happy-dom
import type { Operation } from "document-model";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IndexApiError } from "./index-api.js";
import {
  loadMissedChanges,
  received,
  type Ask,
  type SyncedReactor,
} from "./missed-changes.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) => ({
  ...(await orig<object>()),
  ambientRenownTokenProvider: () => Promise.resolve("a-token"),
}));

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

const ROSTERS = ["owners", "admins", "members", "guests"];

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
  /** The documents whose revisions the Switchboard looked up. */
  const lookedUp: string[] = [];
  const ask = (async (query: string, variables: Record<string, unknown>) => {
    if (query.includes("IssueyardRevisions")) {
      asked.push("revisions");
      // Powerhouse gives the first 200 and says that there are no more.
      const ids = Object.keys(there)
        .filter((id) => id !== "drive")
        .slice(0, 200);
      lookedUp.push("drive", ...ids);
      return {
        document: { document: listed("drive") },
        findDocuments: {
          items: ids.map(listed),
          hasNextPage: false,
          cursor: null,
        },
      };
    }
    if (query.includes("IssueyardDocumentRevisions")) {
      const id = variables.id as string;
      asked.push(`revisions of ${id}`);
      if (!there[id])
        throw new IndexApiError(
          id === "hidden" ? "FORBIDDEN" : "NOT_FOUND",
          "Failed to fetch document",
        );
      lookedUp.push(id);
      return { document: { document: listed(id) } };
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
  /** The documents whose changes this browser fails to apply. */
  const failing = new Set<string>();
  const reactor: Pick<SyncedReactor, "client" | "reactor"> = {
    client: {
      get: (id) =>
        here[id]
          ? Promise.resolve({
              header: {
                revision: revisions(here[id]),
                documentType: id === "workspace" ? "issueyard/workspace" : "x",
              },
              state: {
                global: here[id].document && {
                  rosters: Object.fromEntries(ROSTERS.map((n) => [n, n])),
                },
              },
            })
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
      waitForJob: (job) =>
        Promise.resolve({ status: job === "failed" ? "FAILED" : "READ_READY" }),
    },
    reactor: {
      load: (id, _branch, operations, _signal, meta) => {
        const scope = operations[0].action.scope;
        const actions = operations.map(({ action }) => action.id);
        loads.push({ id, scope, actions, from: meta.sourceRemote });
        if (failing.has(id)) return Promise.resolve({ id: "failed" });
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
  return {
    run,
    asked,
    lookedUp,
    ask,
    remote,
    reactor,
    loads,
    here,
    unsent,
    failing,
  };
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

describe("when the app opens a drive", () => {
  const SERVER = "https://switchboard.example.com";

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-30T08:00:00.000Z") });
    localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (window as { ph?: unknown }).ph;
  });

  type Answer = { data?: unknown; errors?: unknown[] };
  const UNKNOWN_FIELD: Answer = {
    errors: [
      {
        message: 'Cannot query field "indexHeads" on type "Query".',
        extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
      },
    ],
  };

  /** A Switchboard whose index has the `global` scope of `there`, or answers with `index`. */
  function opened(there: Copy, here: Copy, index?: () => Answer) {
    const both = pair(there, here);
    const heads: Record<string, number> = {};
    for (const [id, scopes] of Object.entries(there))
      if (!["drive", "view", ...ROSTERS].includes(id))
        heads[id] = scopes.global.length - 1;
    /** The queries that don't reach the Switchboard. */
    const lost = new Set<string>();
    const fromIndex = vi.fn(
      index ??
        (() => ({
          data: {
            indexHeads: {
              drive: Object.entries(revisions(there.drive)).map(
                ([scope, revision]) => ({ scope, revision }),
              ),
              documents: Object.entries(heads).map(
                ([id, headOperationIndex]) => ({ id, headOperationIndex }),
              ),
            },
          },
        })),
    );
    vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
      const { query, variables } = JSON.parse(init.body) as {
        query: string;
        variables: Record<string, unknown>;
      };
      let answer: Answer;
      if (url === `${SERVER}/graphql/issueyard`) answer = fromIndex();
      else {
        expect(url).toBe(`${SERVER}/graphql/r`);
        expect(query).not.toContain("indexHeads");
        for (const name of lost)
          if (query.includes(name)) throw new TypeError("Failed to fetch");
        answer = await both.ask(query, variables).then(
          (data) => ({ data }),
          ({ message, code }: IndexApiError) => ({
            errors: [{ message, extensions: { code } }],
          }),
        );
      }
      return { ok: true, status: 200, json: () => Promise.resolve(answer) };
    });
    const channel = {
      ...both.remote.channel,
      config: { url: `${SERVER}/graphql/r` },
    };
    (window as { ph?: unknown }).ph = {
      reactorClientModule: {
        ...both.reactor,
        reactorModule: {
          syncModule: {
            syncManager: { list: () => [{ ...both.remote, channel }] },
          },
        },
      },
    };
    /** Loads the page with the drive open, and returns how to open the drive again in it. */
    const loadPage = async () => {
      vi.resetModules();
      const { completeDrive } = await import("./missed-changes.js");
      const open = async () => {
        const stop = completeDrive("drive");
        await vi.advanceTimersByTimeAsync(60_000);
        stop();
      };
      await open();
      return open;
    };
    return { ...both, heads, lost, fromIndex, loadPage };
  }

  const issues = (count: number): Copy =>
    Object.fromEntries(
      Array.from({ length: count }, (_, n) => [
        `issue-${n}`,
        { document: [`c${n}`], global: [`t${n}`, `u${n}`] },
      ]),
    );

  it("looks up every document's revisions once a day, not at every page load", async () => {
    const there = { drive, ...issues(200) };
    const { loadPage, lookedUp, fromIndex, loads } = opened(
      there,
      structuredClone(there),
    );
    await loadPage();
    expect(lookedUp).toHaveLength(201);
    await loadPage();
    await loadPage();
    expect(lookedUp).toHaveLength(201);
    expect(fromIndex).toHaveBeenCalledTimes(3);
    vi.setSystemTime(new Date("2026-12-31T08:00:00.000Z"));
    await loadPage();
    expect(lookedUp).toHaveLength(402);
    expect(loads).toEqual([]);
  });

  const document = { document: ["c"], global: ["t"] };
  const comparisons = (asked: string[]) =>
    asked.filter((what) => what === "revisions").length;

  it("compares all revisions at each page load until one finds nothing missing", async () => {
    const there = { drive, view: document };
    const { loadPage, asked, loads, here, failing } = opened(there, {
      drive: { ...drive },
    });
    failing.add("view");
    await loadPage();
    await loadPage();
    expect(comparisons(asked)).toBe(2);
    expect(here.view).toBeUndefined();
    failing.clear();
    await loadPage();
    expect(here.view).toEqual(document);
    // The page may have closed before what it loaded was on the disk.
    delete here.view;
    await loadPage();
    expect(here.view).toEqual(document);
    loads.length = 0;
    await loadPage();
    expect(comparisons(asked)).toBe(5);
    await loadPage();
    expect(comparisons(asked)).toBe(5);
    expect(loads).toEqual([]);
  });

  it("compares again at the next page load after it left a document with unsent changes alone", async () => {
    const { loadPage, loads, here, unsent } = opened(
      { drive, view: { document: ["c"], global: ["t", "u"] } },
      { drive: { ...drive }, view: structuredClone(document) },
    );
    unsent.push({ documentId: "view" });
    await loadPage();
    expect(loads).toEqual([]);
    unsent.length = 0;
    await loadPage();
    expect(here.view.global).toEqual(["t", "u"]);
  });

  it("compares once a day too when a count differs and no change is missing", async () => {
    const { loadPage, asked, loads } = opened(
      { drive, view: { document: ["c"], global: ["t", "t"] } },
      { drive: { ...drive }, view: structuredClone(document) },
    );
    await loadPage();
    await loadPage();
    expect(comparisons(asked)).toBe(1);
    expect(loads).toEqual([]);
  });

  it.each([
    ["is gone", undefined],
    ["is only half here", {}],
  ])(
    "loads a roster that %s at the next page load, though it compared today",
    async (_, left) => {
      const there: Copy = { drive, workspace: document };
      for (const name of ROSTERS) there[name] = document;
      const { loadPage, asked, here } = opened(there, structuredClone(there));
      await loadPage();
      await loadPage();
      expect(comparisons(asked)).toBe(1);
      if (left) here.guests = left;
      else delete here.guests;
      await loadPage();
      expect(here.guests).toEqual(document);
      expect(comparisons(asked)).toBe(2);
    },
  );

  it("tries again when the drive is opened again after a request for one document got lost", async () => {
    const there: Copy = { drive, ...issues(1) };
    const { loadPage, here, lost, loads } = opened(
      there,
      structuredClone(there),
    );
    await loadPage();
    delete here["issue-0"];
    lost.add("IssueyardDocumentRevisions");
    const openAgain = await loadPage();
    expect(loads).toEqual([]);
    lost.clear();
    await openAgain();
    expect(here["issue-0"]).toEqual(there["issue-0"]);
  });

  it("loads what is missing after the first 200 documents, asking only for that one", async () => {
    const there = { drive, ...issues(250) };
    const here = structuredClone(there) as Copy;
    delete here["issue-240"];
    const { loadPage, loads, asked } = opened(there, here);
    await loadPage();
    expect(loads.map(({ id, scope }) => [id, scope])).toEqual([
      ["issue-240", "document"],
      ["issue-240", "global"],
    ]);
    expect(asked).toEqual([
      "revisions of issue-240",
      "issue-240/document",
      "issue-240/global",
      "revisions",
    ]);
  });

  it("finds a lost change of the drive itself at the next page load", async () => {
    const there: Copy = { drive: { ...drive }, ...issues(1) };
    const { loadPage, loads } = opened(there, structuredClone(there));
    await loadPage();
    there.drive = { document: ["d1", "d2"], global: ["g1", "add-file"] };
    await loadPage();
    expect(loads).toEqual([
      {
        id: "drive",
        scope: "global",
        actions: ["add-file"],
        from: "the-switchboard",
      },
    ]);
  });

  it("takes an index that is behind, or a row without an operation, for nothing missing", async () => {
    const there = { drive, ...issues(3) };
    const { loadPage, heads, asked, loads } = opened(
      there,
      structuredClone(there),
    );
    await loadPage();
    asked.length = 0;
    heads["issue-0"] = 0;
    heads["issue-1"] = -1;
    delete heads["issue-2"];
    heads["not-here"] = -1;
    await loadPage();
    expect(asked).toEqual([]);
    expect(loads).toEqual([]);
  });

  it("goes on with the others when the Switchboard no longer gives some documents of the index", async () => {
    const there = { drive, ...issues(1) };
    const { loadPage, heads, here, loads } = opened(there, {
      drive: { ...drive },
    });
    delete heads["issue-0"];
    heads.gone = 4;
    heads.hidden = 4;
    heads["issue-0"] = 1;
    await loadPage();
    expect(loads.map(({ id }) => id)).toEqual(["issue-0", "issue-0"]);
    expect(here.gone).toBeUndefined();
    expect(here.hidden).toBeUndefined();
  });

  it("compares all revisions at every page load with a server that has no such query", async () => {
    const there = { drive, ...issues(2) };
    const { loadPage, asked } = opened(
      there,
      structuredClone(there),
      () => UNKNOWN_FIELD,
    );
    await loadPage();
    await loadPage();
    expect(asked).toEqual(["revisions", "revisions"]);
  });

  it.each([
    [
      "refuses the person",
      () => ({
        errors: [{ message: "No", extensions: { code: "NOT_FOUND" } }],
      }),
    ],
    [
      "can't be reached",
      () => {
        throw new TypeError("Failed to fetch");
      },
    ],
  ] as [string, () => Answer][])(
    "asks for no revisions when the index %s",
    async (_, answer) => {
      const { loadPage, asked, loads, fromIndex } = opened(
        { drive, ...issues(2) },
        { drive: { ...drive } },
        answer,
      );
      await loadPage();
      expect(fromIndex).toHaveBeenCalled();
      expect(asked).toEqual([]);
      expect(loads).toEqual([]);
    },
  );
});
