// What a bot makes in Issueyard besides issues, against an in-process
// Switchboard as in bots.test.ts.
import { generateId, type Action } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { projectDefaults } from "../../../document-models/project/defaults.js";
import { Project } from "../../../document-models/project/index.js";
import {
  allow,
  botContext,
  carryOut,
  changeAs,
  look,
  lyingIn,
  offerHere,
  propose,
  type ContextOptions,
} from "../../../tests/harness/assistants/index.js";
import type { TestIdentity } from "../../../tests/harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../../../tests/harness/tracker/index.js";
import type {
  IssueState,
  ProjectState,
  WorkspaceState,
} from "../../../processors/agent-gateway/index.js";
import type { BotContext, Done, Offer, Values } from "./agreement.js";
import { onceHeader } from "../admin.js";
import { idFrom } from "./changes.js";
import { keysFor } from "./projects.js";

let tracker: Tracker;
let workspace: TrackerWorkspace;
let alice: TestIdentity;
let bob: TestIdentity;
let gina: TestIdentity;
let adam: TestIdentity;
let secret: string;
let names: Record<string, string>;

const ALICE = { asker: "Alice", decided: "Alice" };
const at = () => new Date().toISOString();

async function stateOf<T>(id: string): Promise<T> {
  const document = await tracker.switchboard.client.read.get(id);
  return (document.state as unknown as { global: T }).global;
}

async function run(id: string, ...actions: Action[]) {
  const job = await tracker.switchboard.client.write.execute(
    id,
    "main",
    actions,
  );
  await job.readable;
}

const ctxFor = (
  readers: ContextOptions["readers"],
  more: Partial<ContextOptions> = {},
): BotContext =>
  botContext(tracker, {
    driveId: workspace.driveId,
    readers,
    names,
    ...more,
  });

const tell = async (name: string, args: Values = {}, ctx = ctxFor([alice])) =>
  (await look(tracker, ctx, name, args)).text;

async function done(
  name: string,
  args: Values,
  { by = ALICE, ctx = ctxFor([alice, bob]), changeId = generateId() } = {},
) {
  const plan = await propose(ctx, name, args);
  const answer = (await allow(
    tracker,
    ctx,
    name,
    args,
    plan,
    changeId,
    by,
  )) as Done;
  return { plan, answer, changeId, id: answer.documents[0]?.id };
}

/** A change as Issueyard offers it, with what the harness's copy leaves out. */
const offered = (name: string) =>
  (
    (globalThis as Record<symbol, unknown>)[
      Symbol.for("powerhouse.assistants")
    ] as Map<string, Offer>
  )
    .get("issueyard")!
    .changes.find((one) => one.name === name)!;

const lineOf = (
  { lines }: { lines: { label: string; after: string }[] },
  label: string,
) => lines.find((one) => one.label === label)?.after;

const projectsNow = async () =>
  (await stateOf<WorkspaceState>(workspace.workspaceId)).projects;

/** Carries a change out, but lets `fail` stop one of its mutations. */
async function stopped(
  name: string,
  args: Values,
  changeId: string,
  /** "before" and nothing arrives; "after" and only the answer is lost. */
  fail: (mutation: string, nth: number) => "before" | "after" | false,
) {
  const ctx = ctxFor([alice]);
  const plan = await propose(ctx, name, args);
  const change = changeAs(tracker, alice.address.toLowerCase());
  let nth = 0;
  const run = offerHere()
    .changes!.find((one) => one.name === name)!
    .run(plan.todo, {
      ...ctx,
      changeId,
      by: { bot: "Helper", owner: "Alice", ...ALICE },
      change: async (subgraph, mutation, values) => {
        nth += 1;
        const how = fail(mutation, nth);
        if (how === "before") throw new Error("it stopped");
        const answer = await change(subgraph, mutation, values);
        if (how === "after") throw new Error("it stopped");
        return answer;
      },
    });
  // Whoever asks for it still sees it fail; a test that ends before doesn't
  // leave it behind for the whole run to stumble over.
  run.catch(() => undefined);
  return { ctx, plan, run };
}

beforeAll(async () => {
  tracker = await startTracker();
  [alice, bob, gina, adam] = await Promise.all(
    ["alice", "bob", "gina", "adam"].map((name) => tracker.identity(name)),
  );
  names = {
    [alice.address]: "Alice",
    [bob.address]: "Bob",
    [gina.address]: "Gina",
    [adam.address]: "Adam",
  };
  workspace = await tracker.createWorkspace(alice, "acme");
  await tracker.addMember(workspace, bob, "members");
  await tracker.addMember(workspace, gina, "guests");
  await tracker.addMember(workspace, adam, "admins");
  await tracker.createProject(alice, workspace, "BIL");
  // By `createProject`, so that its key is taken.
  const made = await tracker.call<{ createProject: { projectId: string } }>(
    `mutation ($workspaceId: PHID!) {
      createProject(input: { workspaceId: $workspaceId, key: "SEC", name: "Takeover", restricted: true }) { projectId }
    }`,
    { workspaceId: workspace.workspaceId },
    alice,
  );
  secret = made.data!.createProject.projectId;
}, 240_000);

afterAll(async () => {
  await tracker?.stop();
}, 30_000);

describe("making a project", () => {
  const name = "issueyard_add_project";

  it("puts the wish that it is for into it, on one card", async () => {
    const args = {
      name: "Timetracking",
      issues: [
        {
          title: "Add timesheets to contributor invoices each month",
          labels: ["feature"],
          assignees: ["Bob"],
        },
      ],
    };
    const { plan, answer, id } = await done(name, args);
    expect(plan.title).toBe(
      "Make the project “Timetracking” (TIME) with an issue",
    );
    expect(plan.touches).toEqual([workspace.driveId]);
    expect(plan.lines).toEqual([
      { label: "Project", after: "Timetracking" },
      { label: "Key", after: "TIME, so its issues are TIME-1, TIME-2" },
      { label: "Labels", after: "feature" },
      {
        label: "Statuses",
        after: "Backlog, Todo, In Progress, In Review, Done, Canceled",
      },
      { label: "Who sees it", after: "Everybody in the workspace" },
      {
        label: "Issue 1",
        after:
          "Add timesheets to contributor invoices each month\nStatus: Todo · Priority: none · Assigned to: Bob · Labels: feature",
      },
    ]);
    expect(answer.text).toBe(
      "Made the project TIME Timetracking. Added as TIME-1: Add timesheets to contributor invoices each month.",
    );
    const project = await stateOf<ProjectState>(id);
    expect(project).toMatchObject({
      key: "TIME",
      name: "Timetracking",
      restricted: false,
      labels: [{ name: "feature" }],
    });
    // The same statuses as the card and as a project made in the app.
    expect(project.statuses.map((status) => status.name).join(", ")).toBe(
      lineOf(plan, "Statuses"),
    );
    const issue = await stateOf<IssueState>(answer.documents[1].id);
    expect(issue).toMatchObject({
      projectId: id,
      assignees: [{ address: bob.address.toLowerCase() }],
      labelIds: [project.labels[0].id],
      statusId: project.statuses.find((one) => one.name === "Todo")!.id,
      createdBy: { address: alice.address.toLowerCase() },
    });
    expect(await tell("issueyard_overview")).toContain("TIME Timetracking");
    await expect(propose(ctxFor([alice]), name, args)).rejects.toThrow(
      "There is a project “Timetracking” already: TIME.",
    );
  });

  it("leads to it, and takes what was said of its look", async () => {
    const args = {
      name: "Time Off",
      key: "off",
      description: "Holidays and sick leave",
      icon: "🏖",
      color: "#22C55E",
      lead: "Adam",
      labels: ["Holiday", "holiday", "Sick"],
    };
    const { plan, answer, id } = await done(name, args);
    expect(plan.lines).toEqual(
      expect.arrayContaining([
        { label: "Description", after: "Holidays and sick leave" },
        { label: "Lead", after: "Adam" },
        { label: "Labels", after: "Holiday, Sick" },
      ]),
    );
    expect(await stateOf<ProjectState>(id)).toMatchObject({
      key: "OFF",
      description: "Holidays and sick leave",
      icon: "🏖",
      color: "#22c55e",
      leadAddress: adam.address.toLowerCase(),
      labels: [{ name: "Holiday" }, { name: "Sick" }],
    });
    // The harness keeps what the chat reads; the buttons are asked for here.
    expect(answer.text).toBe("Made the project OFF Time Off.");
    const change = offered(name);
    const plain = { name: "Links" };
    const ctx = ctxFor([alice]);
    const { links } = await change.run((await change.plan(plain, ctx)).todo, {
      ...ctx,
      change: changeAs(tracker, alice.address.toLowerCase()),
      by: { bot: "Helper", owner: "Alice", ...ALICE },
      changeId: generateId(),
    });
    expect(links).toEqual([{ label: "Open the project", at: "#/acme/LINK" }]);
  });

  it("takes another key where the first is in use, and says nothing of whose it is", async () => {
    const ctx = ctxFor([alice]);
    // SEC is the key of the restricted project, BIL that of an open one.
    const why = async (key: string) => {
      const refusal = await propose(ctx, name, { name: "Any", key }).then(
        () => "",
        (error: Error) => error.message,
      );
      return refusal.replaceAll(key, "KEY");
    };
    const taken = await why("SEC");
    expect(taken).toContain("can't be used for a new project");
    for (const key of ["BIL", "SETTINGS", "2FAST", "WAYTOOLONGAKEY"])
      expect(await why(key)).toBe(taken);
    const plan = await propose(ctx, name, { name: "Secret" });
    expect(JSON.stringify(plan)).not.toMatch(/taken|restricted|in use/);
    expect(lineOf(plan, "Key")).toMatch(/^SECR,/);
    expect(keysFor("Time Off")[0]).toBe("TO");
    expect(keysFor("Übersicht 2")[0]).toBe("UBER");
    await expect(propose(ctx, name, { name: "时间" })).rejects.toThrow(
      "Say which key",
    );
  });

  it("isn't made with a key that somebody took after it was shown", async () => {
    const ctx = ctxFor([alice]);
    const plan = await propose(ctx, name, { name: "Race", key: "RACE" });
    const other = await tracker.createProject(alice, workspace, "RACE");
    await run(
      other,
      Project.actions.setProjectDetails({ name: "Faster", at: at() }),
    );
    const before = (await projectsNow()).length;
    await expect(
      carryOut(tracker, ctx, name, plan, generateId(), ALICE),
    ).rejects.toThrow("The key RACE can't be used");
    expect((await projectsNow()).length).toBe(before);
  });

  it("takes an admin: as the bot's owner, and as whoever says yes", async () => {
    const args = { name: "Not like this" };
    for (const owner of [bob, gina])
      await expect(propose(ctxFor([owner, alice]), name, args)).rejects.toThrow(
        /Only admins and owners .* Settings, Projects/,
      );
    const ctx = ctxFor([adam, alice, bob]);
    const plan = await propose(ctx, name, args);
    const before = (await projectsNow()).length;
    await expect(
      carryOut(tracker, ctx, name, plan, generateId(), {
        asker: "Alice",
        decided: "Bob",
      }),
    ).rejects.toThrow("Bob may not change this in Issueyard, so an admin");
    expect((await projectsNow()).length).toBe(before);
    // The card asks for it before anybody clicks.
    const change = offered(name);
    const mays = await Promise.all(
      [alice, adam, bob, gina].map(({ address }) =>
        change.may!(address, {}, ctx),
      ),
    );
    expect(mays).toEqual([true, true, false, false]);
    await done(name, args, { ctx, by: { asker: "Bob", decided: "Adam" } });
  });

  it("is made once, however often it is carried out", async () => {
    const args = {
      name: "Twice",
      issues: [{ title: "One" }, { title: "Two" }],
    };
    const { plan, answer, changeId, id } = await done(name, args);
    const before = (await projectsNow()).length;
    const again = await carryOut(
      tracker,
      ctxFor([alice]),
      name,
      plan,
      changeId,
      ALICE,
    );
    expect(again.documents).toEqual(answer.documents);
    expect(again.documents[0].id).toBe(id);
    expect((await projectsNow()).length).toBe(before);
    expect((await stateOf<ProjectState>(id)).labels).toEqual([]);
  });

  it("goes on where it was stopped", async () => {
    const args = {
      name: "Stopped",
      labels: ["one"],
      issues: [{ title: "First", labels: ["one"] }, { title: "Second" }],
    };
    // Made, but nobody heard of it.
    const lost = await stopped(name, args, "lost-answer", (mutation) =>
      mutation.includes("createProject(") ? "after" : false,
    );
    await expect(lost.run).rejects.toThrow("it stopped");
    const before = (await projectsNow()).length;
    const again = await carryOut(
      tracker,
      lost.ctx,
      name,
      lost.plan,
      "lost-answer",
      ALICE,
    );
    expect(again.text).toMatch(
      /^Made the project STOP Stopped\. Added 2 issues/,
    );
    expect((await projectsNow()).length).toBe(before);

    // An issue that doesn't get through is said, with what is there.
    let sent = 0;
    const half = await stopped(
      name,
      { ...args, name: "Halfway" },
      "half-made",
      (mutation) =>
        mutation.includes("IssueyardChange") && (sent += 1) === 3
          ? "before"
          : false,
    );
    await expect(half.run).rejects.toThrow(
      /^Made the project HALF Halfway, but not all of its issues\. Only 1 of 2 were added: HALF-\d+\./,
    );
    const ended = await carryOut(
      tracker,
      half.ctx,
      name,
      half.plan,
      "half-made",
      ALICE,
    );
    expect(ended.documents).toHaveLength(3);
    const halfway = (await projectsNow()).filter(({ key }) => key === "HALF");
    expect(halfway).toHaveLength(1);
  });

  it("ends what a server left when it stopped in the middle", async () => {
    const { read, write } = tracker.switchboard.client;
    const ctx = ctxFor([alice]);
    for (const [title, key, isBegun] of [
      ["Bare", "BARE", false],
      ["Begun", "BEGU", true],
    ] as const) {
      const changeId = `left-${key}`;
      const plan = await propose(ctx, name, { name: title });
      const { at: planned } = plan.todo as { at: string };
      // As `createProject` had stored it by then.
      const left = onceHeader(
        await read.newDocument("issueyard/project", { name: title }),
        { id: idFrom(changeId, "project"), at: planned },
        ["project", workspace.workspaceId, alice.address.toLowerCase()],
      );
      const added = await write.drives.addFile(workspace.driveId, left);
      await added.readable;
      if (isBegun)
        await run(
          added.documentId,
          Project.actions.initProject({
            workspaceId: workspace.workspaceId,
            key,
            name: title,
            restricted: false,
            ...projectDefaults((status) => `kept ${status}`),
            at: at(),
          }),
        );
      const done = await carryOut(tracker, ctx, name, plan, changeId, ALICE);
      expect(done.documents).toEqual([
        { id: added.documentId, title: `${key} ${title}` },
      ]);
      const { statuses, key: has } = await stateOf<ProjectState>(
        added.documentId,
      );
      expect(has).toBe(key);
      expect(statuses[0].id.startsWith("kept")).toBe(isBegun);
      expect(
        (await projectsNow()).filter((one) => one.key === key),
      ).toHaveLength(1);
    }
  });

  it("isn't made for a client that says it is too old", async () => {
    const change = changeAs(tracker, alice.address.toLowerCase());
    const ask = (client?: string) =>
      change(
        "issueyard",
        "mutation ($input: CreateProjectInput!) { createProject(input: $input) { projectId } }",
        {
          input: {
            workspaceId: workspace.workspaceId,
            key: "AGED",
            name: "Aged",
            once: { id: generateId(), at: at(), client },
          },
        },
      );
    for (const client of ["1.0.0", "nonsense", undefined])
      await expect(ask(client)).rejects.toThrow("Update the app");
  });

  it("makes one also where two servers do it at the same moment", async () => {
    const ctx = ctxFor([alice]);
    const plan = await propose(ctx, name, { name: "Both" });
    const both = await Promise.all(
      [0, 1].map(() => carryOut(tracker, ctx, name, plan, "both-ways", ALICE)),
    );
    expect(both[0].documents).toEqual(both[1].documents);
    expect(
      (await projectsNow()).filter(({ key }) => key === "BOTH"),
    ).toHaveLength(1);
  });

  it("says of a restricted project no more than before", async () => {
    // Its name is free for others: it isn't said that there is one.
    const { name: hidden } = await stateOf<ProjectState>(secret);
    const plan = await propose(ctxFor([alice]), name, { name: hidden });
    expect(plan.title).toContain(hidden);
  });

  it("isn't stopped by an archived project, but by its name", async () => {
    const old = await tracker.createProject(alice, workspace, "OLD");
    await run(
      old,
      Project.actions.setProjectDetails({ name: "Old times", at: at() }),
      Project.actions.archiveProject({ at: at() }),
    );
    await until(
      () => tell("issueyard_overview"),
      (text) => text.includes("1 archived"),
      10_000,
    );
    await expect(
      propose(ctxFor([alice]), name, { name: "old TIMES" }),
    ).rejects.toThrow("already: OLD, which is archived");
  });

  it("refuses what the card or the app wouldn't take", async () => {
    const ctx = ctxFor([alice]);
    const wrong: [Values, string][] = [
      [{ name: " " }, "needs a name"],
      [{ name: "X".repeat(81) }, "needs a name"],
      [{ name: "Fine", color: "red" }, "#6b7280"],
      [{ name: "Fine", icon: "data:image/png;base64,AAAA" }, "in its settings"],
      [
        { name: "Fine", issues: Array(21).fill({ title: "One" }) },
        "up to 20 issues",
      ],
      [{ name: "Fine", issues: [{ title: "" }] }, "needs a title"],
    ];
    for (const [args, why] of wrong)
      await expect(propose(ctx, name, args)).rejects.toThrow(why);
    // As much as goes in still fits on a card.
    const plan = await propose(ctx, name, {
      name: "Much",
      description: "About all of it",
      icon: "⏱",
      color: "#fff",
      lead: "Bob",
      labels: ["a"],
      issues: Array.from({ length: 20 }, (_, nth) => ({ title: `No. ${nth}` })),
    });
    expect(plan.lines.length).toBeLessThanOrEqual(30);
  });
});

/** Puts a document into the drive, as the app does. */
async function lay(type: string, name: string, begin: Action) {
  const { read, write } = tracker.switchboard.client;
  const document = await read.newDocument(type, { name });
  const added = await write.drives.addFile(workspace.driveId, document);
  await added.readable;
  await run(added.documentId, begin);
  return added.documentId;
}

const documentsNow = async () =>
  (await lyingIn(tracker, workspace.driveId)).size;

/** What each kind makes when it is asked for something new. */
const NEW: [string, Values][] = [
  ["issueyard_initiative", { title: "Once only" }],
  ["issueyard_save_plan", { issue: "BIL-1", title: "Once only", text: "How" }],
  ["issueyard_view", { name: "Once only", everybody: true }],
  ["issueyard_dashboard", { name: "Once only", add: [{ show: "pulse" }] }],
];

describe("making what isn't a project", () => {
  beforeAll(async () => {
    const { answer } = await done("issueyard_add_issue", {
      project: "BIL",
      title: "Send the invoices",
    });
    expect(answer.text).toContain("BIL-1");
  });

  it("is for members, and for whoever says yes no less", async () => {
    const isAt = await documentsNow();
    for (const [name, args] of NEW) {
      await expect(propose(ctxFor([gina, alice]), name, args)).rejects.toThrow(
        "Guests can read and comment",
      );
      const ctx = ctxFor([bob, alice, gina]);
      const plan = await propose(ctx, name, args);
      expect(
        [lineOf(plan, "Who sees it")],
        `${name} says who will see it`,
      ).toEqual(["Everybody in the workspace"]);
      await expect(
        carryOut(tracker, ctx, name, plan, generateId(), {
          asker: "Bob",
          decided: "Gina",
        }),
      ).rejects.toThrow("Gina may not change this");
    }
    expect(await documentsNow()).toBe(isAt);
  });

  it("makes one, however often and wherever it was stopped", async () => {
    for (const [name, args] of NEW)
      for (const how of ["before", "after"] as const) {
        const its = { ...args };
        for (const key of ["name", "title"])
          if (key in its) its[key] = `Stopped ${how}`;
        const isAt = await documentsNow();
        const changeId = generateId();
        // The document is there by then, but its first action isn't sure.
        const half = await stopped(name, its, changeId, (mutation) =>
          mutation.includes("IssueyardChange") ? how : false,
        );
        await expect(half.run).rejects.toThrow();
        const again = () =>
          carryOut(tracker, ctxFor([alice]), name, half.plan, changeId, ALICE);
        const first = await again();
        const second = await again();
        expect(second.documents, name).toEqual(first.documents);
        expect(await documentsNow(), `${name} stopped ${how}`).toBe(isAt + 1);
      }
  }, 60_000);

  it("makes no second one of the same name", async () => {
    for (const [name, args] of NEW.filter(
      ([name]) => name !== "issueyard_save_plan",
    )) {
      await done(name, args);
      await expect(propose(ctxFor([alice]), name, args)).rejects.toThrow(
        "There is one called “Once only” already",
      );
    }
  });

  it("makes an initiative, shows it and changes it", async () => {
    const name = "issueyard_initiative";
    const { answer, id, plan } = await done(name, {
      title: "Go live",
      description: "All of it",
      status: "active",
      owner: "Bob",
      target_date: "2030-02-01",
      add_projects: ["BIL"],
    });
    expect(answer.links).toEqual([
      { label: "Open the initiative", at: `#/acme/initiatives/${id}` },
    ]);
    expect(lineOf(plan, "Projects")).toBe("BIL");
    const told = await tell("issueyard_saved", {
      kind: "initiative",
      name: "go live",
    });
    for (const said of ["Status: active", "Owner: Bob", "BIL", "All of it"])
      expect(told).toContain(said);
    expect(await tell("issueyard_overview")).toContain("Go live");

    // A restricted project in it stays, and nobody is told of it.
    const { Initiative } =
      await import("../../../document-models/initiative/index.js");
    await run(
      id,
      Initiative.actions.addInitiativeProject({ projectId: secret, at: at() }),
    );
    const change = await done(name, {
      initiative: "Go live",
      title: "Live",
      status: "completed",
      target_date: "none",
      remove_projects: ["BIL"],
    });
    expect(change.plan.lines).toEqual([
      { label: "Initiative", after: "Go live" },
      { label: "Title", before: "Go live", after: "Live" },
      { label: "Status", before: "active", after: "completed" },
      { label: "Target", before: "2030-02-01", after: "none" },
      { label: "Projects", before: "BIL", after: "none" },
    ]);
    expect(await stateOf<Record<string, unknown>>(id)).toMatchObject({
      title: "Live",
      status: "COMPLETED",
      targetDate: null,
      projectIds: [secret],
    });
    expect(
      await tell("issueyard_saved", { kind: "initiative", name: "Live" }),
    ).toMatch(/Projects: none/);
    await expect(
      propose(ctxFor([alice]), name, { initiative: "Live", title: "Live" }),
    ).rejects.toThrow("like that already");
    await expect(
      propose(ctxFor([alice]), name, {
        title: "Backwards",
        start_date: "2030-02-01",
        target_date: "2030-01-01",
      }),
    ).rejects.toThrow("can't end before it starts");
    await expect(
      propose(ctxFor([alice]), name, { title: "S", add_projects: ["SEC"] }),
    ).rejects.toThrow(/^(?!.*Takeover).*SEC/);
  });

  it("writes a plan and changes it, and Issueyard keeps the old text", async () => {
    const name = "issueyard_save_plan";
    const { id } = await done(name, {
      issue: "BIL-1",
      title: "How to send them",
      text: "First this",
    });
    // Its number comes by itself.
    const ref = await until(
      async () =>
        /BIL-1\/P\d+(?=[^\n]*How to send them)/.exec(
          await tell("issueyard_issue", { issue: "BIL-1" }),
        )?.[0],
      Boolean,
      10_000,
    );
    const args = { plan: ref, text: "Then that" };
    const ctx = ctxFor([alice]);
    const late = await propose(ctx, name, args);
    await done(name, args);
    const state = await stateOf<{ body: string }>(id);
    expect(state.body).toBe("Then that");
    const kept = await tracker.switchboard.client.read.getOperations(id);
    expect(JSON.stringify(kept.results)).toContain("First this");
    // What was shown is about a text that is no longer there.
    await expect(
      carryOut(tracker, ctx, name, late, generateId(), ALICE),
    ).rejects.toThrow();
    expect((await stateOf<{ body: string }>(id)).body).toBe("Then that");
  });

  it("saves a view only for everybody, and tells nothing of private ones", async () => {
    const name = "issueyard_view";
    await expect(
      propose(ctxFor([alice]), name, { name: "Mine" }),
    ).rejects.toThrow("that person saves it in Issueyard");
    const { answer, id, plan } = await done(name, {
      name: "Bob's urgent",
      everybody: true,
      project: "BIL",
      priority: "urgent",
      assignee: "Bob",
      status: "open",
      layout: "table",
      sort: "dueDate",
    });
    expect(lineOf(plan, "Shows")).toMatch(/assignee Bob, priority urgent/);
    expect(answer.links?.[0].at).toBe(`#/acme/BIL/view/${id}`);
    const state = await stateOf<{
      filters: string;
      display: string;
      private: boolean;
    }>(id);
    expect(state.private).toBe(false);
    const { readFilterSet } =
      await import("../../../packages/filters/src/index.js");
    expect(readFilterSet(JSON.parse(state.filters))).toBeTruthy();

    const { View } = await import("../../../document-models/view/index.js");
    const viewOf = (title: string, isPrivate: boolean, projectId?: string) =>
      lay(
        "issueyard/view",
        title,
        View.actions.initView({
          name: title,
          icon: null,
          scope: projectId
            ? { kind: "PROJECT", projectId }
            : { kind: "WORKSPACE", projectId: null },
          layout: "BOARD",
          filters: "{}",
          display: "{}",
          private: isPrivate,
          position: 1,
          at: at(),
        }),
      );
    await viewOf("Just for me", true);
    await viewOf("Of the takeover", false, secret);
    const all = await tell("issueyard_overview");
    expect(all).toContain("Bob's urgent");
    for (const hidden of ["Just for me", "Of the takeover"]) {
      expect(all).not.toContain(hidden);
      const refusal = await tell("issueyard_saved", {
        kind: "view",
        name: hidden,
      }).catch((error: Error) => error.message);
      expect(refusal).toContain("There is no view");
      await expect(
        propose(ctxFor([alice]), name, { view: hidden, name: "New" }),
      ).rejects.toThrow("There is no view");
    }

    const change = await done(name, {
      view: "bob's urgent",
      name: "Urgent",
      priority: "high",
      layout: "board",
    });
    expect(change.plan.lines.map(({ label }) => label)).toEqual([
      "View",
      "Name",
      "Shows",
      "As",
      "Changes for",
    ]);
    expect(
      await tell("issueyard_saved", { kind: "view", name: "Urgent" }),
    ).toMatch(/Shows: priority high\nAs: board/);
  });

  // The settings of a bot name neither, so that nobody can give it these.
  it("makes and shows both for a bot that was given what can be chosen", async () => {
    const chosen = { types: ["issueyard/project", "issueyard/issue"] };
    const ctx = () => ctxFor([alice, bob], chosen);
    const forAll = { name: "Lately", everybody: true };
    await done("issueyard_view", forAll, { ctx: ctx() });
    await done(
      "issueyard_dashboard",
      { name: "Lately on", add: [{ show: "issue_count" }] },
      { ctx: ctx() },
    );
    const told = await tell("issueyard_overview", {}, ctx());
    expect(told).toContain("Lately");
    expect(told).toContain("Lately on");
    const view = { kind: "view", name: "Lately" };
    expect(await tell("issueyard_saved", view, ctx())).toContain("Shows:");
    const blind = ctxFor([alice], { types: ["issueyard/project"] });
    expect(await tell("issueyard_saved", view, blind)).toContain(
      "wasn't given views",
    );
  });

  it("makes a dashboard, and changes what is on it", async () => {
    const name = "issueyard_dashboard";
    const { answer, id } = await done(name, {
      name: "Week",
      project: "BIL",
      add: [
        { show: "issue_count", title: "Open" },
        { show: "breakdown", by: "assignee" },
        { show: "recent_issues", priority: "urgent" },
      ],
    });
    expect(answer.links?.[0].at).toBe(`#/acme/BIL/dashboards/${id}`);
    type Widgets = {
      widgets: { id: string; type: string; x: number; y: number }[];
    };
    const { widgets } = await stateOf<Widgets>(id);
    expect(widgets.map(({ type, x, y }) => [type, x, y])).toEqual([
      ["issue_count", 0, 0],
      ["breakdown", 3, 0],
      ["recent_issues", 0, 5],
    ]);
    const told = await tell("issueyard_saved", {
      kind: "dashboard",
      name: "Week",
    });
    expect(told).toContain("On it: 3");
    expect(told).toContain("priority urgent");
    await done(name, {
      dashboard: "Week",
      add: [{ show: "activity_feed" }],
      remove: ["Open"],
    });
    const after = (await stateOf<Widgets>(id)).widgets;
    expect(after.map(({ type }) => type)).toEqual([
      "breakdown",
      "recent_issues",
      "activity_feed",
    ]);
    expect(after.slice(0, 2)).toMatchObject(widgets.slice(1));
    await expect(
      propose(ctxFor([alice]), name, { dashboard: "Week", remove: ["Open"] }),
    ).rejects.toThrow("There is nothing called “Open” on it");
    await expect(
      propose(ctxFor([alice]), name, {
        dashboard: "Week",
        add: [{ show: "burnup", priority: "high" }],
      }),
    ).rejects.toThrow("has no filters");
  });
});

describe("changing a project", () => {
  const name = "issueyard_update_project";
  let id: string;

  beforeAll(async () => {
    ({ id } = await done("issueyard_add_project", {
      name: "Workshop",
      key: "WORK",
      labels: ["Old"],
    }));
  });

  it("takes an admin, and does what its card says", async () => {
    const args = {
      project: "WORK",
      name: "Workshops",
      icon: "🔧",
      lead: "Bob",
      add_labels: ["Wood", "Metal"],
      rename: [
        { what: "label", from: "old", to: "Paint" },
        { what: "status", from: "In Review", to: "Check" },
      ],
      add_statuses: [{ name: "Waiting", category: "started" }],
      turn_on: ["cycles"],
    };
    await expect(propose(ctxFor([bob, alice]), name, args)).rejects.toThrow(
      "Only admins and owners",
    );
    const { plan, answer, changeId } = await done(name, args);
    expect(plan.lines).toEqual([
      { label: "Project", after: "WORK Workshop" },
      { label: "Name", before: "Workshop", after: "Workshops" },
      { label: "Icon", before: "none", after: "🔧" },
      { label: "Lead", before: "none", after: "Bob" },
      { label: "Label", before: "Old", after: "Paint" },
      { label: "Status", before: "In Review", after: "Check" },
      { label: "New labels", after: "Wood, Metal" },
      { label: "New status", after: "Waiting (started)" },
      { label: "Turned on", after: "cycles" },
    ]);
    expect(answer.links?.[0].at).toBe("#/acme/WORK");
    await carryOut(tracker, ctxFor([alice]), name, plan, changeId, ALICE);
    const state = await stateOf<ProjectState>(id);
    expect(state).toMatchObject({
      name: "Workshops",
      icon: "🔧",
      leadAddress: bob.address.toLowerCase(),
      features: { cycles: true, initiatives: true, subIssues: true },
    });
    expect(state.labels.map((one) => one.name)).toEqual([
      "Paint",
      "Wood",
      "Metal",
    ]);
    expect(state.statuses.filter((one) => one.name === "Waiting")).toHaveLength(
      1,
    );
    expect(state.statuses.some((one) => one.name === "Check")).toBe(true);
  });

  it("refuses what the app wouldn't take", async () => {
    const wrong: [Values, string][] = [
      [{ add_labels: ["wood"] }, "has a label “wood” already"],
      [{ rename: [{ what: "label", from: "Nope", to: "X" }] }, "no label"],
      [
        { add_statuses: [{ name: "Done", category: "completed" }] },
        "has a status “Done” already",
      ],
      [{ name: "BIL" }, "There is a project"],
      [{ name: "Workshops" }, "like that already"],
      [{ turn_on: ["cycles"], turn_off: ["cycles"] }, "at once"],
    ];
    for (const [args, why] of wrong)
      await expect(
        propose(ctxFor([alice]), name, { project: "WORK", ...args }),
      ).rejects.toThrow(why);
    await expect(
      propose(ctxFor([alice]), name, { project: "SEC", name: "X" }),
    ).rejects.toThrow(/^(?!.*Takeover)/);
  });

  it("gets a cycle from a member, once, and none that overlaps", async () => {
    const cycle = "issueyard_cycle";
    const ctx = ctxFor([bob, alice]);
    const by = { asker: "Bob", decided: "Bob" };
    const args = {
      project: "WORK",
      name: "Sprint 1",
      start_date: "2031-01-01",
      end_date: "2031-01-14",
    };
    await expect(
      propose(ctx, cycle, { ...args, project: "BIL" }),
    ).rejects.toThrow("cycles turned off");
    await expect(propose(ctxFor([gina]), cycle, args)).rejects.toThrow(
      "Guests can read",
    );
    const { plan, changeId } = await done(cycle, args, { ctx, by });
    await carryOut(tracker, ctx, cycle, plan, changeId, by);
    expect((await stateOf<ProjectState>(id)).cycles).toHaveLength(1);
    await expect(
      propose(ctx, cycle, { ...args, name: "Sprint 2" }),
    ).rejects.toThrow("overlaps with “Sprint 1”");
    await done(
      cycle,
      {
        project: "WORK",
        cycle: "Sprint 1",
        goal: "Tidy",
        end_date: "2031-01-10",
      },
      { ctx, by },
    );
    expect((await stateOf<ProjectState>(id)).cycles).toMatchObject([
      { name: "Sprint 1", goal: "Tidy", endDate: "2031-01-10" },
    ]);
  });
});

describe("moving an issue", () => {
  const name = "issueyard_move_issue";
  const add = async (args: Values) =>
    (await done("issueyard_add_issue", args)).id;
  const keyNow = async (id: string) =>
    (await tell("issueyard_issue", { issue: id })).split("\n")[0];

  it("takes what lies under it along, and ends what a stop left", async () => {
    await done("issueyard_add_project", { name: "Target", key: "TGT" });
    await done("issueyard_update_project", {
      project: "BIL",
      add_labels: ["Only here"],
    });
    for (const how of ["whole", "before", "after"] as const) {
      const top = await add({
        project: "BIL",
        title: `Top ${how}`,
        labels: ["Only here"],
        status: "In Progress",
      });
      const topKey = /BIL-\d+/.exec(await keyNow(top))![0];
      const child = await add({
        project: "BIL",
        title: `Child ${how}`,
        parent: topKey,
      });
      const childKey = /BIL-\d+/.exec(await keyNow(child))![0];
      const grandchild = await add({
        project: "BIL",
        title: `Grandchild ${how}`,
        parent: childKey,
      });
      const args = { issue: topKey, project: "TGT" };
      const changeId = generateId();
      let sent = 0;
      const half = await stopped(name, args, changeId, (mutation) =>
        how !== "whole" && mutation.includes("IssueyardChange") && ++sent === 2
          ? how
          : false,
      );
      expect(lineOf(half.plan, "Goes with it")).toContain(childKey);
      expect(lineOf(half.plan, "Labels lost")).toContain("Only here");
      expect(lineOf(half.plan, "Status")).toBe("In Progress");
      if (how === "whole")
        expect((await half.run).text).toMatch(
          /^Moved BIL-\d+ to TGT Target, with the 2 issues under it\. It is TGT-\d+ now\.$/,
        );
      else
        await expect(half.run).rejects.toThrow(
          "but not everything that lies under it",
        );
      await carryOut(tracker, half.ctx, name, half.plan, changeId, ALICE);
      const [a, b, c] = await Promise.all(
        [top, child, grandchild].map((id) => stateOf<IssueState>(id)),
      );
      expect(new Set([a, b, c].map((one) => one.projectId)).size).toBe(1);
      expect(a.projectId).not.toBe(workspace.workspaceId);
      expect([a.parentId ?? null, b.parentId, c.parentId]).toEqual([
        null,
        top,
        child,
      ]);
      expect(a.labelIds).toEqual([]);
      for (const one of [a, b, c]) expect(one.formerNumbers).toHaveLength(1);
      // The old key still leads to it.
      expect(await keyNow(topKey)).toContain("TGT-");
    }
  }, 60_000);

  it("is refused where the app refuses it", async () => {
    const id = await add({ project: "BIL", title: "Stays" });
    const key = /BIL-\d+/.exec(await keyNow(id))![0];
    await expect(
      propose(ctxFor([alice]), name, { issue: key, project: "BIL" }),
    ).rejects.toThrow("in BIL already");
    await expect(
      propose(ctxFor([gina]), name, { issue: key, project: "TGT" }),
    ).rejects.toThrow("Guests can read");
    await expect(
      propose(ctxFor([alice]), name, { issue: key, project: "SEC" }),
    ).rejects.toThrow(/^(?!.*Takeover)/);
  });

  it("puts an issue into an initiative, and rewrites that one's text", async () => {
    const { id: initiative } = await done("issueyard_initiative", {
      title: "Bigger aim",
      description: "Old text",
    });
    const id = await add({ project: "BIL", title: "Part of it" });
    const key = /BIL-\d+/.exec(await keyNow(id))![0];
    const { plan } = await done("issueyard_update_issue", {
      issue: key,
      initiative: "bigger aim",
    });
    expect(lineOf(plan, "Initiative")).toBe("Bigger aim");
    expect((await stateOf<IssueState>(id)).initiativeId).toBe(initiative);
    await done("issueyard_rewrite_description", {
      initiative: "Bigger aim",
      description: "New text",
    });
    expect(
      (await stateOf<{ description: string }>(initiative)).description,
    ).toBe("New text");
    await done("issueyard_update_issue", { issue: key, initiative: "none" });
    expect((await stateOf<IssueState>(id)).initiativeId ?? null).toBeNull();
  });
});
