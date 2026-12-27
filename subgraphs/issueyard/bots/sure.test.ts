// What must hold however a change is carried out and whatever a model passes
// in, against an in-process Switchboard as in bots.test.ts.
import { generateId, type Action } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Issue } from "../../../document-models/issue/index.js";
import { Project } from "../../../document-models/project/index.js";
import type {
  IssueState,
  ProjectState,
  WorkspaceState,
} from "../../../processors/agent-gateway/index.js";
import {
  allow,
  botContext,
  carryOut,
  changeAs,
  look,
  lyingIn,
  offerHere,
  propose,
} from "../../../tests/harness/assistants/index.js";
import type { TestIdentity } from "../../../tests/harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../../../tests/harness/tracker/index.js";
import { onceHeader } from "../admin.js";
import type { Values } from "./agreement.js";

let tracker: Tracker;
let workspace: TrackerWorkspace;
let alice: TestIdentity;
let bob: TestIdentity;
let secret: string;
let secretDrive: string;

const ALICE = { asker: "Alice", decided: "Alice" };
const at = () => new Date().toISOString();

async function stateOf<T>(id: string): Promise<T> {
  const document = await tracker.switchboard.client.read.get(id);
  return (document.state as unknown as { global: T }).global;
}

async function run(id: string, ...actions: Action[]) {
  const { write } = tracker.switchboard.client;
  await (
    await write.execute(id, "main", actions)
  ).readable;
}

const ctxFor = () =>
  botContext(tracker, {
    driveId: workspace.driveId,
    readers: [alice, bob],
    names: { [alice.address]: "Alice", [bob.address]: "Bob" },
  });

async function done(name: string, args: Values, changeId = generateId()) {
  const ctx = ctxFor();
  const plan = await propose(ctx, name, args);
  const answer = await allow(tracker, ctx, name, args, plan, changeId, ALICE);
  return { plan, answer, id: answer.documents[0]?.id };
}

const lineOf = (
  { lines }: { lines: { label: string; after: string }[] },
  label: string,
) => lines.find((one) => one.label === label)?.after;

const projectsNow = async () =>
  (await stateOf<WorkspaceState>(workspace.workspaceId)).projects;

const documentsNow = async () =>
  (await lyingIn(tracker, workspace.driveId)).size;

/** `createProject` in Alice's name, as a bot asks for it. */
const create = (input: Values) =>
  changeAs(tracker, alice.address.toLowerCase())(
    "issueyard",
    "mutation ($input: CreateProjectInput!) { createProject(input: $input) { projectId key } }",
    { input: { workspaceId: workspace.workspaceId, ...input } },
  ) as Promise<{ createProject: { projectId: string; key: string } }>;

const refusalOf = (work: Promise<unknown>) =>
  work.then(
    () => undefined,
    (error: Error) => error,
  );

beforeAll(async () => {
  tracker = await startTracker();
  [alice, bob] = await Promise.all(
    ["alice", "bob"].map((name) => tracker.identity(name)),
  );
  workspace = await tracker.createWorkspace(alice, "acme");
  await tracker.addMember(workspace, bob, "members");
  await tracker.createProject(alice, workspace, "BIL");
  const made = await tracker.call<{
    createProject: { projectId: string; driveId: string };
  }>(
    `mutation ($workspaceId: PHID!) {
      createProject(input: { workspaceId: $workspaceId, key: "SEC", name: "Takeover", restricted: true }) { projectId driveId }
    }`,
    { workspaceId: workspace.workspaceId },
    alice,
  );
  ({ projectId: secret, driveId: secretDrive } = made.data!.createProject);
  await done("issueyard_update_project", {
    project: "BIL",
    turn_on: ["cycles"],
    add_statuses: [{ name: "Waiting", category: "started" }],
  });
  await done("issueyard_add_project", { name: "Target", key: "TGT" });
}, 240_000);

afterAll(async () => {
  await tracker?.stop();
}, 30_000);

describe("two servers at the same moment", () => {
  it(
    "both end well, and make one of each",
    { tags: ["slow"], timeout: 120_000 },
    async () => {
      await done("issueyard_add_issue", { project: "BIL", title: "Top" });
      await done("issueyard_add_issue", {
        project: "BIL",
        title: "Under it",
        parent: "BIL-1",
      });
      const all: [string, Values, number][] = [
        [
          "issueyard_add_project",
          {
            name: "Both",
            description: "Once",
            labels: ["one", "two"],
            issues: [{ title: "First", labels: ["one"] }, { title: "Second" }],
          },
          3,
        ],
        ["issueyard_initiative", { title: "Both" }, 1],
        ["issueyard_view", { name: "Both", everybody: true }, 1],
        ["issueyard_dashboard", { name: "Both", add: [{ show: "pulse" }] }, 1],
        [
          "issueyard_save_plan",
          { issue: "BIL-1", title: "Both", text: "How" },
          1,
        ],
        ["issueyard_add_issue", { project: "BIL", title: "Both" }, 1],
        [
          "issueyard_cycle",
          {
            project: "BIL",
            name: "Both",
            start_date: "2035-01-01",
            end_date: "2035-01-14",
          },
          0,
        ],
        [
          "issueyard_update_project",
          { project: "BIL", add_labels: ["Red", "Blue"] },
          0,
        ],
        ["issueyard_move_issue", { issue: "BIL-1", project: "TGT" }, 0],
      ];
      for (const [name, args, more] of all) {
        const isAt = await documentsNow();
        const plan = await propose(ctxFor(), name, args);
        const changeId = generateId();
        const both = await Promise.allSettled(
          [0, 1].map(() =>
            carryOut(tracker, ctxFor(), name, plan, changeId, ALICE),
          ),
        );
        expect(
          both.map((one) =>
            one.status === "fulfilled" ? "well" : String(one.reason),
          ),
          name,
        ).toEqual(["well", "well"]);
        expect(await documentsNow(), name).toBe(isAt + more);
      }
    },
  );
});

describe("whatever a model passes in", () => {
  /** What each kind takes, so that only what is put into it is wrong. */
  const FINE: Record<string, Values> = {
    issueyard_add_issues: { project: "BIL", issues: [{ title: "One" }] },
    issueyard_move_issue: { issue: "BIL-1", project: "TGT" },
    issueyard_add_project: { name: "Fine" },
    issueyard_update_project: { project: "BIL", name: "Other" },
    issueyard_cycle: {
      project: "BIL",
      name: "Fine",
      start_date: "2040-01-01",
      end_date: "2040-01-10",
    },
    issueyard_initiative: { title: "Fine" },
    issueyard_save_plan: { issue: "BIL-1", title: "Fine", text: "How" },
    issueyard_view: { name: "Fine", everybody: true },
    issueyard_dashboard: { name: "Fine" },
  };
  const many = Array.from({ length: 1000 }, (_, nth) => `n${nth}`);
  const JUNK: unknown[] = [
    5,
    true,
    {},
    { a: 1 },
    [],
    [null],
    [5],
    ["x"],
    "x".repeat(100_000),
    many,
    many.map((name) => ({ name, title: name, show: "pulse", what: "label" })),
  ];

  it(
    "ends in a card or in a sentence",
    { tags: ["slow"], timeout: 300_000 },
    async () => {
      for (const [name, args] of Object.entries(FINE)) {
        const { parameters } = offerHere().changes!.find(
          (one) => one.name === name,
        )!;
        const { properties } = parameters as { properties: object };
        const calls = Object.keys(properties).flatMap((key) =>
          JUNK.map((value) => ({ key, value })),
        );
        for (const { key, value } of calls) {
          const error = await refusalOf(
            propose(ctxFor(), name, { ...args, [key]: value }),
          );
          if (!error) continue;
          const of = `${name} ${key} ${JSON.stringify(value).slice(0, 40)}: ${error.message.slice(0, 200)}`;
          expect(error.name, of).toBe("Error");
          expect(error.message, of).toMatch(/^[A-Z“][^\n]*[.]$/);
          expect(error.message, of).not.toContain("another shape");
          // Power Chat cuts a sentence that is too long, and its end says what to do.
          expect(error.message.length, of).toBeLessThan(500);
        }
      }
    },
  );

  it("doesn't leave out what it can't read", async () => {
    const wrong: [string, Values, string][] = [
      ["issueyard_add_project", { name: "A", issues: "One, two" }, "issues"],
      ["issueyard_add_project", { name: "A", issues: ["One"] }, "issues"],
      ["issueyard_dashboard", { name: "A", add: { show: "pulse" } }, "add"],
      ["issueyard_view", { view: ["A"], name: "B", everybody: true }, "view"],
      ["issueyard_view", { name: "A", everybody: true, blocked: "x" }, "blo"],
    ];
    for (const [name, args, what] of wrong)
      await expect(propose(ctxFor(), name, args), what).rejects.toThrow(what);
  });

  it("takes no name that nobody can see, and no signs that turn it around", async () => {
    for (const name of ["\u200b", "\u2060\ufeff", "\u202e"])
      for (const [kind, args] of [
        ["issueyard_add_project", { name, key: "NONE" }],
        ["issueyard_add_project", { name: "A", labels: [name] }],
        ["issueyard_initiative", { title: name }],
        ["issueyard_view", { name, everybody: true }],
      ] as const)
        await expect(propose(ctxFor(), kind, args)).rejects.toThrow("name");
    const { id } = await done("issueyard_initiative", {
      title: "Up\u202edown \ud800 \u0000end",
      description: "One\u0000 two \ud800",
    });
    const { title, description } = await stateOf<{
      title: string;
      description: string;
    }>(id);
    expect(title).toBe("Up down \ufffd end");
    expect(description).toBe("One two \ufffd");
  });

  it("isn't taken at its word where it means nothing", async () => {
    const { id } = await done("issueyard_add_project", {
      name: "Plain",
      icon: "none",
      lead: "none",
      color: "none",
    });
    const plain = await stateOf<ProjectState>(id);
    expect([plain.icon, plain.color, plain.leadAddress]).toEqual([
      null,
      null,
      null,
    ]);
    // Many models fill in every field, with nothing in most of them.
    const empty = { status: "", label: "", assignee: "", blocked: false };
    await done("issueyard_view", {
      name: "Kept",
      everybody: true,
      priority: "high",
    });
    const change = await propose(ctxFor(), "issueyard_view", {
      ...empty,
      view: "Kept",
      name: "Still kept",
    });
    expect(lineOf(change, "Shows")).toBeUndefined();
    const plan = await propose(ctxFor(), "issueyard_dashboard", {
      name: "Counts",
      add: [
        { ...empty, show: "issue_count" },
        { ...empty, show: "burnup" },
      ],
    });
    expect(lineOf(plan, "New on it (1)")).toContain("not completed");
  });

  it("isn't renamed twice on one card", async () => {
    await expect(
      propose(ctxFor(), "issueyard_update_project", {
        project: "BIL",
        rename: [
          { what: "status", from: "Todo", to: "Next" },
          { what: "status", from: "Todo", to: "Later" },
        ],
      }),
    ).rejects.toThrow("only once");
  });
});

describe("moving an issue with what lies under it", () => {
  const name = "issueyard_move_issue";
  const add = async (args: Values) => {
    const { answer, id } = await done("issueyard_add_issue", {
      project: "BIL",
      ...args,
    });
    return { id, key: /BIL-\d+/.exec(answer.text)![0] };
  };

  it("takes archived ones along, and says which status each one gets", async () => {
    const top = await add({ title: "Top" });
    const open = await add({
      title: "x".repeat(200),
      parent: top.key,
      status: "Waiting",
    });
    const old = await add({ title: "Old", parent: top.key });
    await run(old.id, Issue.actions.archive({ at: at() }));
    const plan = await until(
      () => propose(ctxFor(), name, { issue: top.key, project: "TGT" }),
      ({ touches }) => touches.length === 3,
      10_000,
    );
    expect(lineOf(plan, "Goes with it")).toContain(`${old.key} Old`);
    expect(lineOf(plan, "Other status")).toBe(
      `${open.key}: Waiting → In Progress`,
    );
    const answer = await carryOut(
      tracker,
      ctxFor(),
      name,
      plan,
      generateId(),
      ALICE,
    );
    expect(answer.text).toMatch(/^Moved BIL-\d+ to TGT Target, with the 2/);
    const [a, b, c] = await Promise.all(
      [top, open, old].map(({ id }) => stateOf<IssueState>(id)),
    );
    expect(b.projectId).toBe(a.projectId);
    expect(c.projectId).toBe(a.projectId);
    expect(c.archivedAt).toBeTruthy();
  }, 60_000);

  it("says nothing of one that lies in a restricted project", async () => {
    const top = await add({ title: "Seen" });
    const { read, write } = tracker.switchboard.client;
    const { statuses } = await stateOf<ProjectState>(secret);
    const document = await read.newDocument("issueyard/issue", { name: "Hid" });
    const added = await write.drives.addFile(secretDrive, document);
    await added.readable;
    await run(
      added.documentId,
      Issue.actions.initIssue({
        projectId: secret,
        title: "Hidden",
        description: "",
        revisionId: generateId(),
        statusId: statuses[0].id,
        sortKey: "a0",
        priority: "NONE",
        source: "NATIVE",
        parentId: top.id,
        at: at(),
      }),
    );
    // Its owner's index does know it.
    await until(
      () =>
        ctxFor().ask(
          "issueyard",
          `query ($w: PHID!, $ids: [PHID!]!) { issueChildren(workspaceId: $w, parentIds: $ids) { id } }`,
          { w: workspace.workspaceId, ids: [top.id] },
        ),
      ({ issueChildren }) => (issueChildren as unknown[]).length === 1,
      10_000,
    );
    const { plan } = await done(name, { issue: top.key, project: "TGT" });
    expect(plan.touches).toEqual([top.id]);
    expect(JSON.stringify(plan)).not.toMatch(/Hidden|Goes with it/);
    expect((await stateOf<IssueState>(added.documentId)).projectId).toBe(
      secret,
    );
  }, 60_000);

  it("still says what moved when it is asked for again", async () => {
    const top = await add({ title: "Twice" });
    const ctx = ctxFor();
    const plan = await propose(ctx, name, {
      issue: top.key,
      project: "Target",
    });
    const changeId = generateId();
    await carryOut(tracker, ctx, name, plan, changeId, ALICE);
    // A name isn't a project's for good; what was shown is still that one.
    await done("issueyard_update_project", { project: "TGT", name: "Renamed" });
    const again = await carryOut(tracker, ctx, name, plan, changeId, ALICE);
    expect(again.text).toMatch(new RegExp(`^Moved ${top.key} to TGT Renamed`));
  }, 60_000);
});

describe("asking for a project once", () => {
  const once = (id = generateId()) => ({ id, at: at(), client: "99.0.0" });

  it("is refused for other content under the same id", async () => {
    const same = once();
    const { createProject: made } = await create({
      key: "ONCE",
      name: "Once",
      once: same,
    });
    const again = await create({ key: "ONCE", name: "Once", once: same });
    expect(again.createProject).toEqual(made);
    await expect(
      create({ key: "OTHER", name: "Other", once: same }),
    ).rejects.toThrow("Another project");
    expect((await projectsNow()).some(({ key }) => key === "OTHER")).toBe(
      false,
    );
  });

  it("goes on only with what the same request left", async () => {
    const { read, write } = tracker.switchboard.client;
    const same = once();
    const left = onceHeader(
      await read.newDocument("issueyard/project", { name: "Left" }),
      same,
      ["project", workspace.workspaceId, alice.address.toLowerCase()],
    );
    const added = await write.drives.addFile(workspace.driveId, left);
    await added.readable;
    const { projectDefaults } =
      await import("../../../document-models/project/defaults.js");
    await run(
      added.documentId,
      Project.actions.initProject({
        workspaceId: workspace.workspaceId,
        key: "LEFT",
        name: "Left",
        restricted: false,
        ...projectDefaults((status) => status),
        at: at(),
      }),
    );
    await expect(
      create({ key: "RIGHT", name: "Right", once: same }),
    ).rejects.toThrow("Another project");
    // And it didn't keep that key for itself.
    await create({ key: "RIGHT", name: "Right", once: once() });
    const { createProject } = await create({
      key: "LEFT",
      name: "Left",
      once: same,
    });
    expect(createProject.projectId).toBe(added.documentId);
  });

  it("works again after an attempt that was undone, and keeps no key", async () => {
    const { read, write } = tracker.switchboard.client;
    const same = once();
    // As `createProject` leaves it when it fails after its first step.
    const undone = onceHeader(
      await read.newDocument("issueyard/project", { name: "Undone" }),
      same,
      ["project", workspace.workspaceId, alice.address.toLowerCase()],
    );
    const added = await write.drives.addFile(workspace.driveId, undone);
    await added.readable;
    await (
      await write.deleteDocument(added.documentId)
    ).readable;
    const { createProject } = await create({
      key: "UNDO",
      name: "Undone",
      once: same,
    });
    expect((await stateOf<ProjectState>(createProject.projectId)).key).toBe(
      "UNDO",
    );
  }, 60_000);

  it("lets nobody outside say their version there", async () => {
    const response = await fetch(
      `${tracker.switchboard.url}/graphql/issueyard`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${await alice.bearerToken()}`,
        },
        body: JSON.stringify({
          query:
            "mutation ($input: CreateProjectInput!) { createProject(input: $input) { projectId } }",
          variables: {
            input: {
              workspaceId: workspace.workspaceId,
              key: "OUT",
              name: "Outside",
              once: once(),
            },
          },
        }),
      },
    );
    expect(await response.text()).toContain("Update the app");
  });
});

it(
  "an overview stays whole however much was saved",
  { tags: ["slow"], timeout: 120_000 },
  async () => {
    const { View } = await import("../../../document-models/view/index.js");
    const { read, write } = tracker.switchboard.client;
    for (let nth = 0; nth < 70; nth++) {
      const document = await read.newDocument("issueyard/view", { name: "V" });
      const added = await write.drives.addFile(workspace.driveId, document);
      await added.readable;
      await run(
        added.documentId,
        View.actions.initView({
          name: `Saved ${nth}`,
          icon: null,
          scope: { kind: "WORKSPACE", projectId: null },
          layout: "BOARD",
          filters: "{}",
          display: "{}",
          private: false,
          position: nth,
          at: at(),
        }),
      );
    }
    const { text, documents } = await look(
      tracker,
      ctxFor(),
      "issueyard_overview",
    );
    expect(text).toMatch(/and \d+ more/);
    expect(text).toContain("Members:");
    expect(documents.length).toBeLessThan(150);
  },
);
