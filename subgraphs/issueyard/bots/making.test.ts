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
    const { may } = offered(name);
    const mays = await Promise.all(
      [alice, adam, bob, gina].map(({ address }) => may!(address, {}, ctx)),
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
