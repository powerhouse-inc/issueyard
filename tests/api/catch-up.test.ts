// 02 "Recovery" on a Switchboard after an update of the package. The host
// starts a new version's processors at the present, so what was written while
// Issueyard didn't run reaches the index and the allocator only through their
// own pass over the documents.
import { PGlite } from "@electric-sql/pglite";
import type { ReactorInspector } from "@powerhousedao/reactor";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { generateId, type Action } from "document-model";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Issue } from "../../document-models/issue/index.js";
import { Plan } from "../../document-models/plan/index.js";
import { planPolicy } from "../../document-models/plan/policy.js";
import { IssueIndex } from "../../processors/issue-index/index.js";
import type { DB } from "../../processors/issue-index/schema.js";
import { freshDataDir, REPO_ROOT } from "../harness/switchboard/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

const TABLES = [
  "workspaces",
  "members",
  "projects",
  "statuses",
  "issues",
  "issue_keys",
  "issue_search_text",
  "status_history",
  "activity",
  "plans",
  "plan_revisions",
] as const;
type Dump = Record<(typeof TABLES)[number], Record<string, unknown>[]>;

const dataDir = freshDataDir("catch-up");
const away = freshDataDir("catch-up-away");
let tracker: Tracker;
let workspace: TrackerWorkspace;
let projectId: string;
const at = () => new Date().toISOString();

/** While set, the package registers no processor, as on a server that is down. */
const DOWN = "issueyard.test-processors-down";
/** The operations the host gave the index and the allocator since the last start. */
const DELIVERED = "issueyard.test-delivered";
/** Deliveries come without a state, as in a replay with `operations`. */
const STATELESS = "issueyard.test-stateless";
/** Where each processor stands in its package, by its id. */
const SLOTS = "issueyard.test-slots";
/** While set, called before the package reads the documents of a type. */
const FIND = "issueyard.test-find";
/** While set, the index waits before the issues, and the allocator behind it. */
const HOLD = "issueyard.test-hold";
const shared = globalThis as unknown as {
  [DOWN]: boolean;
  [HOLD]?: Promise<void>;
  [DELIVERED]: Map<string, Set<string>>;
  [STATELESS]?: boolean;
  [SLOTS]: Map<string, number>;
  [FIND]?: (type: string) => Promise<void>;
};

const start = async (issueyardRuns = true) => {
  shared[DOWN] = !issueyardRuns;
  shared[DELIVERED] = new Map();
  shared[SLOTS] = new Map();
  const processors = join(away, "processors.ts");
  writeFileSync(
    processors,
    `import { processorFactory as real } from "${REPO_ROOT}/processors/index.ts";
export const processorFactory = async (module) => {
  if (globalThis["${DOWN}"]) return async () => [];
  const read = new Proxy(module.read, {
    get: (target, name) =>
      name === "find"
        ? async (search, ...rest) => {
            if (search.type === "issueyard/initiative") await globalThis["${HOLD}"];
            await globalThis["${FIND}"]?.(search.type);
            return target.find(search, ...rest);
          }
        : typeof target[name] === "function"
          ? target[name].bind(target)
          : target[name],
  });
  const factory = await real(Object.create(module, { read: { value: read } }));
  return async (header) => {
    const records = await factory(header);
    for (const [slot, { id, processor }] of records.entries()) {
      globalThis["${SLOTS}"].set(id, slot);
      const handle = processor.onOperations.bind(processor);
      processor.onOperations = (entries) => {
        const seen = globalThis["${DELIVERED}"];
        if (!seen.has(id)) seen.set(id, new Set());
        for (const { operation } of entries) seen.get(id).add(operation.id);
        if (!globalThis["${STATELESS}"]) return handle(entries);
        return handle(
          entries.map(({ operation, context }) => ({
            operation,
            context: { ...context, resultingState: undefined },
          })),
        );
      };
    }
    return records;
  };
};
`,
  );
  tracker = await startTracker({
    dataDir,
    keepData: true,
    package: { processors },
  });
};

const run = async (id: string, ...actions: Action[]) => {
  const job = await tracker.switchboard.client.write.execute(
    id,
    "main",
    actions,
  );
  await job.readable;
};

const stateOf = async <T>(id: string) =>
  (
    (await tracker.switchboard.client.read.get(id)).state as unknown as {
      global: T;
    }
  ).global;

const numberOf = async (id: string) =>
  (await stateOf<{ number: number | null }>(id)).number;

const typesOf = async (id: string) =>
  (
    await tracker.switchboard.client.read.getOperations(id, {
      branch: "main",
      scopes: ["global"],
    })
  ).results.map((operation) => operation.action.type);

async function addPlan(issueId: string, title: string) {
  const { read, write } = tracker.switchboard.client;
  const policy = planPolicy(workspace.rosters, workspace.botAddress);
  const draft = await read.newDocument("issueyard/plan", {
    initialState: { auth: policy },
  });
  (draft.state as { auth?: unknown }).auth = policy;
  const added = await write.drives.addFile(workspace.driveId, draft);
  await added.readable;
  await run(
    added.documentId,
    Plan.actions.initPlan({
      issueId,
      title,
      body: `${title}, first`,
      revisionId: generateId(),
      at: at(),
    }),
  );
  return added.documentId;
}

const moveTo = async (id: string, category: string) => {
  const { statuses } = await stateOf<{
    statuses: { id: string; category: string }[];
  }>(projectId);
  const statusId = statuses.find((s) => s.category === category)!.id;
  await run(id, Issue.actions.setStatus({ statusId, sortKey: "a1", at: at() }));
};

const indexDb = async () => {
  const { api } = tracker.switchboard.handle as unknown as {
    api: { relationalDb: IRelationalDb };
  };
  return api.relationalDb.createNamespace<DB>(IssueIndex.getNamespace(""));
};

async function dump(): Promise<Dump> {
  const db = await indexDb();
  const out = {} as Dump;
  for (const table of TABLES) {
    const rows = await db.selectFrom(table).selectAll().execute();
    out[table] = (rows as Record<string, unknown>[])
      .map((row) => JSON.parse(JSON.stringify(row)) as Record<string, unknown>)
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  return out;
}

/** The dump once two in a row agree and every row is at its document's end. */
async function settled(done: (dump: Dump) => boolean): Promise<Dump> {
  let last = "";
  return until(
    dump,
    (now) => {
      const text = JSON.stringify(now);
      const same = text === last;
      last = text;
      return same && done(now);
    },
    30_000,
  );
}

/** Runs SQL in one of the Switchboard's stores while it is stopped. */
async function inStore(find: RegExp, sql: (db: PGlite) => Promise<unknown>) {
  const ph = join(dataDir, ".ph");
  const dir = readdirSync(ph)
    .filter((name) => find.test(name))
    .map((name) => join(ph, name))
    .find(existsSync);
  if (!dir) throw new Error(`No store ${find} in ${readdirSync(ph).join()}`);
  const db = new PGlite(dir);
  try {
    await sql(db);
  } finally {
    await db.close();
  }
}

/** What an update does to the host's cursors: the new version has none. */
const forgetCursors = () =>
  inStore(/reactor/i, (db) => db.exec(`delete from reactor."ProcessorCursor"`));

const forgetIndex = () =>
  inStore(/read/i, async (db) => {
    const { rows } = await db.query<{ table_schema: string }>(
      `select distinct table_schema from information_schema.tables where table_name = 'issue_keys'`,
    );
    for (const row of rows)
      await db.exec(`drop schema "${row.table_schema}" cascade`);
  });

const ids: Record<string, string> = {};
let release = () => {};
let before: Dump;

beforeAll(async () => {
  await start();
  const alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "update");
  await tracker.createWorkspace(alice, "second");
  projectId = await tracker.createProject(alice, workspace, "UP");
  for (const name of ["one", "two", "three"])
    ids[name] = await tracker.createIssue(workspace, projectId, name);
  await moveTo(ids.one, "STARTED");
  ids.plan = await addPlan(ids.one, "Plan");
  await until(
    () => numberOf(ids.plan),
    (number) => number !== null,
    10_000,
  );
  before = await settled(
    (d) => d.issues.length === 3 && d.issues.every((row) => row.key !== null),
  );
  await tracker.stop();

  // Issueyard's processors don't run, and the documents go on.
  await start(false);
  await moveTo(ids.one, "COMPLETED");
  await moveTo(ids.one, "STARTED");
  ids.four = await tracker.createIssue(workspace, projectId, "four");
  await moveTo(ids.four, "STARTED");
  ids.latePlan = await addPlan(ids.two, "Late plan");
  const plan = await stateOf<{ revision: number; revisionId: string }>(
    ids.plan,
  );
  await run(
    ids.plan,
    Plan.actions.updatePlan({
      expectedRevision: plan.revision,
      expectedRevisionId: plan.revisionId,
      revisionId: generateId(),
      title: "Plan, renamed",
      at: at(),
    }),
  );
  await tracker.switchboard.client.write.deleteDocument(ids.three);
  expect(await numberOf(ids.four)).toBeNull();
  await tracker.stop();
  await forgetCursors();
  shared[HOLD] = new Promise((resolve) => {
    release = resolve;
  });
  await start();
}, 180_000);

afterAll(async () => {
  release();
  await tracker?.stop();
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(away, { recursive: true, force: true });
});

const historyOf = (d: Dump, id: string) =>
  d.status_history
    .filter((row) => row.issue_id === id)
    .sort((a, b) => String(a.entered_at).localeCompare(String(b.entered_at)))
    .map((row) => row.category);

describe("an update of the package", () => {
  it("numbers and lists a new issue at once, and brings a changed one up to date with its first change", async () => {
    ids.five = await tracker.createIssue(workspace, projectId, "five");
    expect(
      await until(
        () => numberOf(ids.five),
        (number) => number !== null,
        10_000,
      ),
    ).toBe(4);
    await moveTo(ids.one, "CANCELED");
    const now = await settled(
      (d) =>
        d.issues.some((row) => row.id === ids.five && row.key === "UP-4") &&
        historyOf(d, ids.one).length > 4,
    );
    expect(historyOf(now, ids.one)).toEqual([
      "UNSTARTED",
      "STARTED",
      "COMPLETED",
      "STARTED",
      "CANCELED",
    ]);
    expect(await numberOf(ids.four)).toBeNull();
    release();
  });

  it("then gives the issue and the plan that waited their numbers", async () => {
    expect(
      await until(
        () => numberOf(ids.four),
        (number) => number !== null,
        10_000,
      ),
    ).toBe(5);
    for (const id of [ids.one, ids.two, ids.four, ids.five])
      expect(
        (await typesOf(id)).filter((type) => type === "ASSIGN_NUMBER"),
      ).toHaveLength(1);
    expect(
      await until(
        () => numberOf(ids.latePlan),
        (number) => number !== null,
        10_000,
      ),
    ).toBe(1);
  });

  it("indexes what was written meanwhile, with its history, and drops what was deleted", async () => {
    const now = await settled(
      (d) =>
        d.issues.length === 4 &&
        d.issues.every((row) => row.key !== null) &&
        d.plans.length === 2 &&
        d.plans.every((row) => row.number !== null),
    );
    expect(new Set(now.issues.map((row) => row.id))).toEqual(
      new Set([ids.one, ids.two, ids.four, ids.five]),
    );
    expect(historyOf(now, ids.four)).toEqual(["UNSTARTED", "STARTED"]);
    expect(new Set(now.plans.map((row) => row.title))).toEqual(
      new Set(["Late plan", "Plan, renamed"]),
    );
    expect(now.issue_keys.filter((row) => row.state === "DELETED")).toEqual([
      expect.objectContaining({ issue_id: ids.three, number: 3 }),
    ]);
    // What the index had keeps its rows as they were.
    const kept = (d: Dump) =>
      d.activity.filter((row) =>
        before.activity.some(
          (old) => old.id === row.id && old.issue_id !== ids.three,
        ),
      );
    expect(kept(now)).toEqual(kept(before));
  });

  it("doesn't wait for the host to go through the whole log again", () => {
    const old = [...before.activity, ...before.plan_revisions].map(
      (row) => row.operation_id as string,
    );
    expect(old.length).toBeGreaterThanOrEqual(5);
    for (const id of ["issue-index", "allocator"]) {
      const delivered = shared[DELIVERED].get(id)!;
      expect(delivered.size).toBeGreaterThan(0);
      expect(old.filter((operation) => delivered.has(operation))).toEqual([]);
    }
  });

  it("rebuilds from nothing, and fills again what 1.0.20 left", async () => {
    // The number of the deleted issue is kept out of use.
    const floor = async () =>
      (await stateOf<{ numberFloor: number }>(projectId)).numberFloor;
    expect(await until(floor, (n) => n >= 3, 10_000)).toBeGreaterThanOrEqual(3);
    const last = (await typesOf(projectId)).length - 1;
    const full = await settled((d) =>
      d.projects.some(
        (row) => row.id === projectId && row.head_operation_index === last,
      ),
    );
    await tracker.stop();
    await forgetIndex();
    await start();
    const rebuilt = await settled(
      (d) =>
        d.issues.length === 4 && d.activity.length === full.activity.length,
    );
    // A deleted issue's document is gone, and its key with it (02 "Recovery").
    const rest = (d: Dump) => ({
      ...d,
      issue_keys: d.issue_keys.filter((row) => row.state !== "DELETED"),
    });
    expect(rest(rebuilt)).toEqual(rest(full));

    const lengths = async () =>
      Promise.all(
        [ids.one, ids.two, ids.four, ids.five, projectId].map(
          async (id) => (await typesOf(id)).length,
        ),
      );
    const written = await lengths();
    const legacy = await indexDb();
    await legacy
      .deleteFrom("status_history")
      .where("issue_id", "=", ids.one)
      .execute();
    await legacy.schema
      .alterTable("issues")
      .dropColumn("filled_head")
      .execute();
    await tracker.stop();
    await forgetCursors();
    await start();
    expect(await settled((d) => historyOf(d, ids.one).length === 5)).toEqual(
      rebuilt,
    );
    expect(await lengths()).toEqual(written);
    const db = await indexDb();
    expect(await db.selectFrom("index_errors").selectAll().execute()).toEqual(
      [],
    );
  }, 120_000);

  it("fills again only what 1.0.20 wrote after going back to it", async () => {
    const full = await dump();
    const changes = async () =>
      (
        await (
          await indexDb()
        )
          .selectFrom("index_changes")
          .selectAll()
          .execute()
      )
        .map((row) => row.entity_id)
        .filter((id) => id !== ids.one);
    const known = await changes();
    // 1.0.20 brought this row's head further and stopped before the rest.
    const db = await indexDb();
    await db
      .updateTable("issues")
      .set((eb) => ({ filled_head: eb("head_operation_index", "-", 1) }))
      .where("id", "=", ids.one)
      .execute();
    await db
      .deleteFrom("status_history")
      .where("issue_id", "=", ids.one)
      .execute();
    await tracker.stop();
    await start();
    expect(await settled((d) => historyOf(d, ids.one).length === 5)).toEqual(
      full,
    );
    expect(await changes()).toEqual(known);
  }, 120_000);

  function inspector() {
    return (
      tracker.switchboard.handle as unknown as {
        api: { inspection: { inspector: ReactorInspector } };
      }
    ).api.inspection.inspector;
  }

  async function rerun(id: string) {
    const host = inspector();
    const instances = (await host.getProcessors()).filter(
      (p) => p.processorIndex === shared[SLOTS].get(id),
    );
    expect(instances.length).toBeGreaterThanOrEqual(2);
    await host.rerunProcessor(instances[0].processorId, {
      clear: true,
      fromOrdinal: 0,
    });
  }

  it("reports a failed page to the admin and retries it in the background", async () => {
    const full = await dump();
    shared[FIND] = (type) =>
      type === "issueyard/plan"
        ? Promise.reject(new Error("plan page unavailable"))
        : Promise.resolve();
    try {
      await expect(rerun("issue-index")).rejects.toThrow(
        "plan page unavailable",
      );
      expect((await dump()).issues).toHaveLength(4);
    } finally {
      delete shared[FIND];
    }
    expect(await settled((d) => d.plans.length === 2)).toEqual(full);
  }, 60_000);

  it("gives every number once while an admin clears the allocator", async () => {
    let resume = () => {};
    const hold = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let waiting = false;
    shared[FIND] = async (type) => {
      // Before the pass has read a floor from a project.
      if (type !== "issueyard/project") return;
      waiting = true;
      await hold;
    };
    const clearing = rerun("allocator");
    clearing.catch(() => {});
    try {
      expect(await until(() => Promise.resolve(waiting), Boolean, 5000)).toBe(
        true,
      );
      const id = await tracker.createIssue(workspace, projectId, "six");
      expect(
        await until(
          () => numberOf(id),
          (n) => n !== null,
          10_000,
        ),
      ).toBe(6);
    } finally {
      delete shared[FIND];
      resume();
      await clearing;
    }
    const all = await Promise.all(
      [ids.one, ids.two, ids.four, ids.five].map(numberOf),
    );
    expect(all).toEqual([1, 2, 5, 4]);
  }, 60_000);

  it("numbers and lists what a replay brings without a state", async () => {
    shared[STATELESS] = true;
    try {
      const id = await tracker.createIssue(workspace, projectId, "seven");
      await moveTo(id, "STARTED");
      await moveTo(id, "COMPLETED");
      const now = await settled((d) =>
        d.issues.some(
          (row) =>
            row.id === id &&
            row.key !== null &&
            row.status_category === "COMPLETED",
        ),
      );
      expect(await numberOf(id)).toBe(7);
      expect(
        now.status_history
          .filter((row) => row.issue_id === id)
          .map((row) => row.category),
      ).toEqual(expect.arrayContaining(["STARTED", "COMPLETED"]));
      const types = await typesOf(id);
      expect(types.filter((type) => type === "ASSIGN_NUMBER")).toHaveLength(1);
    } finally {
      shared[STATELESS] = false;
    }
  });
});
