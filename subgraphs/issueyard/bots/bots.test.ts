// What Issueyard offers bots of other apps, against an in-process Switchboard
// with the hosted auth settings, and with a copy of Power Chat's own checks
// around it (tests/harness/assistants).
import { addFile } from "@powerhousedao/shared/document-drive";
import { generateId, type Action } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Issue } from "../../../document-models/issue/index.js";
import { Plan } from "../../../document-models/plan/index.js";
import { planPolicy } from "../../../document-models/plan/policy.js";
import { Project } from "../../../document-models/project/index.js";
import { Workspace } from "../../../document-models/workspace/index.js";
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
  grantRestricted,
  restrictedIssue,
  restrictedProject,
  revokeRestricted,
  type RestrictedProject,
} from "../../../tests/harness/restricted/index.js";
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
import { CHANGES } from "./all-changes.js";
import type { BotChange, BotContext, Values } from "./agreement.js";
import { behind } from "../../../processors/shared/index.js";
import { actionIds } from "./changes.js";
import { lyingHere } from "./yard.js";

let tracker: Tracker;
let workspace: TrackerWorkspace;
let alice: TestIdentity;
let bob: TestIdentity;
let gina: TestIdentity;
let eve: TestIdentity;
let api: string;
let web: string;
let secret: RestrictedProject;
let secretIssue: string;
let login: string;
let slow: string;
let names: Record<string, string>;

const ALICE = { asker: "Alice", decided: "Alice" };
const BOB = { asker: "Bob", decided: "Bob" };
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

const tell = async (
  name: string,
  args: Values = {},
  ctx = ctxFor([alice, bob]),
) => (await look(tracker, ctx, name, args)).text;

/** The number is there, and the index knows the issue. */
const indexed = (id: string, project = "API") =>
  until(
    async () => {
      const { number } = await stateOf<IssueState>(id);
      return number && (await tell("issueyard_issues", { project }));
    },
    (text) => !!text && text.includes(id),
    10_000,
  );

const issueCount = async (project = "API") =>
  Number(
    /(\d+) open issues/.exec(await tell("issueyard_project", { project }))?.[1],
  );

/** Proposes a change, has it allowed, and gives what came of it. */
async function done(
  name: string,
  args: Values,
  { by = ALICE, ctx = ctxFor([alice, bob]), changeId = generateId() } = {},
) {
  const plan = await propose(ctx, name, args);
  const answer = await allow(tracker, ctx, name, args, plan, changeId, by);
  return { plan, answer, changeId, id: answer.documents[0]?.id };
}

const label = (name: string) =>
  Project.actions.createLabel({
    id: generateId(),
    name,
    color: "#112233",
    at: at(),
  });

beforeAll(async () => {
  tracker = await startTracker();
  [alice, bob, gina, eve] = await Promise.all(
    ["alice", "bob", "gina", "eve"].map((name) => tracker.identity(name)),
  );
  names = {
    [alice.address]: "Alice",
    [bob.address]: "Bob",
    [gina.address]: "Gina",
    [eve.address]: "Eve",
  };
  workspace = await tracker.createWorkspace(alice, "acme");
  await tracker.addMember(workspace, bob, "members");
  await tracker.addMember(workspace, gina, "guests");
  api = await tracker.createProject(alice, workspace, "API");
  web = await tracker.createProject(alice, workspace, "WEB");
  await run(api, label("bug"), label("feature"));
  secret = await restrictedProject(tracker, workspace);
  secretIssue = await restrictedIssue(
    tracker,
    workspace,
    secret,
    "Hidden takeover",
  );
  login = await tracker.createIssue(workspace, api, "Login fails", [
    Issue.actions.addComment({
      id: "kept",
      body: "Happens with Safari",
      parentId: null,
      internal: false,
      at: at(),
    }),
    Issue.actions.addComment({
      id: "gone",
      body: "the password is hunter2",
      parentId: null,
      internal: false,
      at: at(),
    }),
    Issue.actions.redactComment({ id: "gone", at: at() }),
  ]);
  slow = await tracker.createIssue(workspace, api, "Search is slow", [
    Issue.actions.addRelation({
      id: generateId(),
      kind: "BLOCKS",
      targetIssueId: login,
      at: at(),
    }),
  ]);
  // By itself: made before the issue's first action, it would sort before it.
  await run(
    login,
    Issue.actions.addAssignee({ address: bob.address, at: at() }),
    Issue.actions.addRelation({
      id: generateId(),
      kind: "RELATES",
      targetIssueId: secretIssue,
      at: at(),
    }),
  );
  const colours = await tracker.createIssue(workspace, web, "New colours");
  await indexed(login);
  await indexed(slow);
  await indexed(colours, "WEB");
  // Numbers reach the list a moment after the documents.
  await until(
    () => tell("issueyard_issues"),
    (text) => ["API-1", "API-2", "WEB-1"].every((key) => text.includes(key)),
    10_000,
  );
}, 240_000);

afterAll(async () => {
  await tracker?.stop();
}, 30_000);

describe("the offer", () => {
  it("is taken by Power Chat whole, and small", () => {
    const offer = offerHere();
    expect(offer.tools.map(({ name }) => name)).toEqual([
      "issueyard_overview",
      "issueyard_project",
      "issueyard_saved",
      "issueyard_issues",
      "issueyard_search",
      "issueyard_issue",
      "issueyard_plan",
      "issueyard_changes",
    ]);
    expect(offer.changes?.map(({ name, careful }) => [name, careful])).toEqual([
      ["issueyard_add_issue", false],
      ["issueyard_add_issues", false],
      ["issueyard_update_issue", false],
      ["issueyard_rewrite_description", true],
      ["issueyard_comment", false],
      ["issueyard_relate_issues", false],
      ["issueyard_move_issue", false],
      ["issueyard_add_project", true],
      ["issueyard_update_project", false],
      ["issueyard_cycle", false],
      ["issueyard_initiative", false],
      ["issueyard_save_plan", false],
      ["issueyard_view", false],
      ["issueyard_dashboard", false],
    ]);
    // Power Chat puts an offer of more than 6,000 letters behind a call.
    const letters = JSON.stringify([
      offer.instructions,
      offer.tools.map(({ name, description, parameters }) => [
        name,
        description,
        parameters,
      ]),
    ]).length;
    expect(letters).toBeLessThan(6_000);
  });
});

describe("looking into the workspace", () => {
  it("tells the projects and who is there, without the restricted one", async () => {
    const text = await tell("issueyard_overview");
    expect(text).toContain("API API");
    expect(text).toContain("2 open issues");
    expect(text).toContain("Alice, Bob, Gina");
    expect(text).not.toContain("SEC");
    expect(text).not.toMatch(/0x[0-9a-f]{6}/i);
  });

  it("tells a project's statuses and labels", async () => {
    const text = await tell("issueyard_project", { project: "api" });
    expect(text).toContain("(unstarted)");
    expect(text).toContain("Labels: bug, feature");
    expect(text).toMatch(/^Turned (on|off): .*cycles/m);
  });

  it("lists by person, status, priority and project", async () => {
    expect(await tell("issueyard_issues", { assignee: "bob" })).toContain(
      "API-1 Login fails",
    );
    expect(
      await tell("issueyard_issues", { assignee: "nobody", project: "API" }),
    ).not.toContain("Login fails");
    expect(await tell("issueyard_issues", { blocked: true })).toContain(
      "1 issues:\n- API-1 Login fails",
    );
    expect(await tell("issueyard_issues", { status: "closed" })).toBe(
      "No issue fits that.",
    );
    expect(await tell("issueyard_issues", { priority: "none" })).toContain(
      "WEB-1 New colours",
    );
    expect(await tell("issueyard_issues", { status: "nonsense" })).toContain(
      "There is no status “nonsense”",
    );
    expect(await tell("issueyard_issues", { limit: 1 })).toContain(
      "1 of 3 issues; the others aren't shown",
    );
  });

  it("finds words, also in comments, but not in the restricted project", async () => {
    expect(await tell("issueyard_search", { text: "safari" })).toContain(
      "API-1 Login fails",
    );
    expect(await tell("issueyard_search", { text: "takeover" })).toBe(
      "No issue has “takeover” in it.",
    );
  });

  it("tells one issue in full, but nothing taken back and nothing restricted", async () => {
    const text = await tell("issueyard_issue", { issue: "API-1" });
    expect(text).toContain("Assigned: Bob");
    expect(text).toContain("Blocked by: API-2 Search is slow");
    expect(text).toContain("Happens with Safari");
    expect(text).toContain("assigned Bob");
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("Hidden");
    expect(text).not.toContain(secretIssue);
    expect(text).not.toContain("Related to");
  });

  it("answers for a restricted issue as for one that isn't there", async () => {
    await until(
      () => stateOf<IssueState>(secretIssue),
      ({ number }) => number !== null,
      10_000,
    );
    const missing = await tell("issueyard_issue", { issue: "API-99" });
    expect(await tell("issueyard_issue", { issue: "SEC-1" })).toBe(
      missing.replace("API-99", "SEC-1"),
    );
    expect(await tell("issueyard_issue", { issue: secretIssue })).toBe(
      missing.replace("API-99", secretIssue),
    );
    expect(await tell("issueyard_issues", { project: "SEC" })).toContain(
      "There is no project “SEC”",
    );
  });

  it("reads a plan by its issue", async () => {
    const policy = planPolicy(workspace.rosters, workspace.botAddress);
    const { read, write } = tracker.switchboard.client;
    const plan = await read.newDocument("issueyard/plan", {
      initialState: { auth: policy },
    });
    (plan.state as { auth?: unknown }).auth = policy;
    const added = await write.drives.addFile(workspace.driveId, plan);
    await added.readable;
    const planId = added.documentId;
    await run(
      planId,
      Plan.actions.initPlan({
        issueId: slow,
        title: "Add an index",
        body: "First measure, then index.",
        revisionId: generateId(),
        at: at(),
      }),
    );
    const text = await until(
      () => tell("issueyard_plan", { plan: "API-2/P1" }),
      (said) => said.includes("First measure"),
      10_000,
    );
    expect(text).toContain("First measure, then index.");
    expect(await tell("issueyard_issue", { issue: "API-2" })).toContain(
      "Plan API-2/P1: Add an index",
    );
    // Without plans, the issue is still there, and doesn't mention them.
    const ctx = ctxFor([alice], {
      types: ["issueyard/project", "issueyard/issue"],
    });
    expect(
      await tell("issueyard_issue", { issue: "API-2" }, ctx),
    ).not.toContain("Add an index");
    expect(await tell("issueyard_plan", { plan: "API-2/P1" }, ctx)).toContain(
      "The bot wasn't given plans of Issueyard",
    );
  });

  it("reads no plan of another drive that this drive's list and issue name", async () => {
    const policy = planPolicy(workspace.rosters, workspace.botAddress);
    const { read, write } = tracker.switchboard.client;
    const hidden = await read.newDocument("issueyard/plan", {
      initialState: { auth: policy },
    });
    (hidden.state as { auth?: unknown }).auth = policy;
    const added = await write.drives.addFile(secret.driveId, hidden);
    await added.readable;
    const planId = added.documentId;
    await run(
      planId,
      Plan.actions.initPlan({
        issueId: secretIssue,
        title: "Buy the rival",
        body: "Offer ten million.",
        revisionId: generateId(),
        at: at(),
      }),
    );
    // The bot answers for Alice, who may read the restricted project. Bob may not.
    await grantRestricted(tracker, workspace, secret, alice);
    try {
      await run(
        workspace.driveId,
        addFile({
          id: planId,
          name: "Mine",
          documentType: "issueyard/plan",
          parentFolder: null,
        }) as Action,
      );
      await run(
        slow,
        Issue.actions.registerPlan({ planId, number: 7, at: at() }),
      );
      const issue = await tell("issueyard_issue", { issue: "API-2" });
      expect(issue).toContain("Search is slow");
      expect(issue).not.toContain("Buy the rival");
      expect(await tell("issueyard_plan", { plan: "API-2/P7" })).not.toContain(
        "ten million",
      );
    } finally {
      await revokeRestricted(tracker, secret, alice);
    }
  });

  it("works the same on a server that keeps no list of a drive's files", async () => {
    const here = ctxFor([alice]);
    const without: BotContext = {
      ...here,
      ask: (subgraph, query, variables) =>
        query.includes("driveNode(")
          ? Promise.reject(
              new Error(
                "Drive node queries are unavailable: no drive node source is configured on this server",
              ),
            )
          : here.ask(subgraph, query, variables),
    };
    // The last two have no document, as an issue that is about to be made.
    const ids = [
      ...[slow, workspace.workspaceId, secretIssue, workspace.driveId],
      ...[generateId(), generateId()],
    ];
    expect(await lyingHere(without, ids)).toEqual(
      new Set([slow, workspace.workspaceId]),
    );
    expect(await lyingHere(ctxFor([alice]), ids)).toEqual(
      new Set([slow, workspace.workspaceId]),
    );
  });

  it("tells what changed since a day", async () => {
    const text = await tell("issueyard_changes", { project: "API" });
    expect(text).toContain("API-1 Login fails");
    expect(text).toContain("assigned Bob");
    expect(text).not.toContain("hunter2");
    const tomorrow = new Date(Date.now() + 86_400_000);
    expect(
      await tell("issueyard_changes", {
        since: tomorrow.toISOString().slice(0, 10),
      }),
    ).toContain("No issue has changed since");
    expect(await tell("issueyard_changes", { since: "soon" })).toContain(
      "has to be a day",
    );
  });
});

describe("who may be told", () => {
  const closed = "Not everybody who can read this conversation";

  it("nobody, once somebody reads along who isn't in the workspace", async () => {
    for (const reader of [eve, "somebody-without-an-address"]) {
      const ctx = ctxFor([alice, reader]);
      for (const { name } of offerHere().tools)
        expect(
          await tell(
            name,
            { issue: "API-1", plan: "API-2/P1", project: "API", text: "login" },
            ctx,
          ),
        ).toContain(closed);
      await expect(
        propose(ctx, "issueyard_add_issue", { title: "X", project: "API" }),
      ).rejects.toThrow(closed);
    }
  });

  it("not a bot of somebody outside", async () => {
    expect(await tell("issueyard_overview", {}, ctxFor([eve]))).toMatch(
      /isn't in this Issueyard workspace|holds no Issueyard workspace/,
    );
  });

  it("guests read too", async () => {
    expect(
      await tell("issueyard_issue", { issue: "API-1" }, ctxFor([gina, alice])),
    ).toContain("Login fails");
  });

  it("the drive of a restricted project is closed", async () => {
    const ctx = ctxFor([alice], { driveId: secret.driveId });
    expect(await tell("issueyard_overview", {}, ctx)).toContain(
      "The drive of a restricted project is closed to bots",
    );
    await expect(
      propose(ctx, "issueyard_add_issue", { title: "X" }),
    ).rejects.toThrow("restricted project");
  });

  // The tests can't have the reactor take a forged one: whatever comes through
  // the reactor subgraph is signed by the Switchboard.
  it("a roster entry that the workspace's own bot didn't sign counts for nothing", async () => {
    const ctx = ctxFor([alice, eve]);
    const signedBy = (appKey: string, address: string): BotContext => ({
      ...ctx,
      memory: new Map(),
      ask: async (subgraph, query, variables) => {
        const data = await ctx.ask(subgraph, query, variables);
        if (variables?.id !== workspace.rosters.guests) return data;
        const { items } = data.documentOperations as { items: object[] };
        items.push({
          error: null,
          deniedReason: null,
          timestampUtcMs: at(),
          action: {
            id: "forged",
            type: "ADD_MEMBER",
            input: { address: eve.address },
            context: { signer: { user: { address }, app: { key: appKey } } },
          },
        });
        return data;
      },
    });
    const { switchboard } = await stateOf<WorkspaceState>(
      workspace.workspaceId,
    );
    expect(
      await tell(
        "issueyard_overview",
        {},
        signedBy("did:key:forged", eve.address),
      ),
    ).toContain(closed);
    // The same entry by the bot counts, so it was the signature.
    expect(
      await tell(
        "issueyard_overview",
        {},
        signedBy(switchboard.appKey, workspace.botAddress),
      ),
    ).toContain("Workspace acme");
  });
});

describe("what other readers get of the documents", () => {
  const cleaned = async (type: string, id: string, ctx = ctxFor([alice])) =>
    (
      await offerHere().clean!(
        [{ id, type, name: "as stored", state: await stateOf(id) }],
        { ...ctx, types: [type] },
      )
    ).at(0);

  it("an issue without what was taken back, addresses and restricted issues", async () => {
    const issue = await cleaned("issueyard/issue", login);
    expect(issue?.name).toBe("API-1 Login fails");
    const text = JSON.stringify(issue);
    expect(text).toContain("Happens with Safari");
    expect(text).toContain('"assignees":["Bob"]');
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain(secretIssue);
    expect(text).not.toMatch(/0x[0-9a-f]{6}|did:key/i);
  });

  it("a workspace without agents, keys, connections and restricted projects", async () => {
    const text = JSON.stringify(
      await cleaned("issueyard/workspace", workspace.workspaceId),
    );
    expect(text).toContain('"key":"API"');
    expect(text).not.toMatch(
      /SEC|0x[0-9a-f]{6}|did:key|agents|roster|switchboard/i,
    );
  });

  it("nothing of views, dashboards, accounts, rosters or what is restricted", async () => {
    for (const type of [
      "issueyard/view",
      "issueyard/dashboard",
      "issueyard/account",
      "powerhouse/reactor-group",
    ])
      expect(
        await offerHere().clean!(
          [{ id: "some-document", type, name: "Private", state: {} }],
          ctxFor([alice]),
        ),
      ).toEqual([]);
    expect(await cleaned("issueyard/issue", secretIssue)).toBeUndefined();
    expect(
      await cleaned("issueyard/project", secret.projectId),
    ).toBeUndefined();
  });

  it("nothing at all when somebody reads along who isn't in the workspace", async () => {
    expect(
      await cleaned("issueyard/issue", login, ctxFor([alice, eve])),
    ).toBeUndefined();
  });
});

describe("adding issues", () => {
  it("shows a card, adds the issue whole and says its number", async () => {
    const { plan, answer, id } = await done(
      "issueyard_add_issue",
      {
        project: "API",
        title: "Export breaks on empty lists",
        description: "Seen on **Monday**.",
        priority: "high",
        assignees: ["Bob"],
        labels: ["Bug"],
        due_date: "2027-02-01",
      },
      { by: BOB },
    );
    expect(plan.title).toBe("Add “Export breaks on empty lists” to API");
    expect(plan.touches).toEqual([workspace.driveId]);
    expect(
      plan.lines.map(({ label: name, after }) => `${name}: ${after}`),
    ).toEqual([
      "Project: API API",
      "Title: Export breaks on empty lists",
      "Description: Seen on **Monday**.",
      expect.stringMatching(/^Status: /),
      "Priority: high",
      "Assigned to: Bob",
      "Labels: bug",
      "Due: 2027-02-01",
    ]);
    const issue = await stateOf<IssueState>(id);
    const project = await stateOf<ProjectState>(api);
    expect(answer.text).toBe(
      `Added as API-${issue.number}: Export breaks on empty lists.`,
    );
    expect(issue).toMatchObject({
      projectId: api,
      source: "NATIVE",
      description: "Seen on **Monday**.",
      statusId: project.statuses.find(
        (one) => one.category === "UNSTARTED" && one.isDefault,
      )?.id,
      priority: "HIGH",
      assignees: [{ address: bob.address.toLowerCase(), githubLogin: null }],
      dueDate: "2027-02-01",
      createdBy: {
        address: bob.address.toLowerCase(),
        label: "through the bot Helper",
      },
    });
    // It is the same kind of document as one the app made, and on top.
    const { read } = tracker.switchboard.client;
    const [made, own] = await Promise.all([read.get(id), read.get(login)]);
    expect((made.state as { auth?: unknown }).auth).toEqual(
      (own.state as { auth?: unknown }).auth,
    );
    expect(made.state.document).toMatchObject({
      version: own.state.document.version,
    });
    expect(made.header.protocolVersions).toEqual(own.header.protocolVersions);
    expect(made.header.name).toBe("Export breaks on empty lists");
    const others = [login, slow].map((one) => stateOf<IssueState>(one));
    for (const other of await Promise.all(others))
      expect(issue.sortKey < other.sortKey).toBe(true);
    await indexed(id);
    expect(await tell("issueyard_issue", { issue: id })).toContain(
      "by Bob (through the bot Helper)",
    );
  });

  it("adds it once, however often it is carried out", async () => {
    const ctx = ctxFor([alice]);
    const args = { project: "API", title: "Only once" };
    const plan = await propose(ctx, "issueyard_add_issue", args);
    const before = await tracker.switchboard.client.read.drives.listNodes(
      workspace.driveId,
      undefined,
      { cursor: "", limit: 100 },
    );
    const ids = [];
    for (let time = 0; time < 2; time += 1) {
      const answer = await carryOut(
        tracker,
        ctx,
        "issueyard_add_issue",
        plan,
        "one-change",
        ALICE,
      );
      expect(answer.text).toMatch(/^Added as API-\d+: Only once\.$/);
      ids.push(answer.documents[0].id);
    }
    expect(ids[0]).toBe(ids[1]);
    const after = await tracker.switchboard.client.read.drives.listNodes(
      workspace.driveId,
      undefined,
      { cursor: "", limit: 100 },
    );
    expect(after.results.length).toBe(before.results.length + 1);
  });

  it("adds a list on one card, the first on top", async () => {
    const { plan, answer } = await done("issueyard_add_issues", {
      project: "WEB",
      issues: [
        { title: "Header", description: "Too tall" },
        { title: "Footer", priority: "low" },
        { title: "Menu", assignees: ["Alice"] },
      ],
    });
    expect(plan.title).toBe("Add 3 issues to WEB WEB");
    expect(plan.lines).toHaveLength(4);
    expect(plan.lines[1].label).toBe("Issue 1");
    expect(plan.lines[1].after).toMatch(/^Header\nStatus: .* · .*\nToo tall$/);
    expect(plan.lines[3].after).toContain("Assigned to: Alice");
    expect(answer.text).toMatch(
      /^Added 3 issues: WEB-\d+, WEB-\d+, WEB-\d+\.$/,
    );
    const made = await Promise.all(
      answer.documents.map(({ id }) => stateOf<IssueState>(id)),
    );
    expect(made.map(({ title }) => title)).toEqual([
      "Header",
      "Footer",
      "Menu",
    ]);
    const keys = made.map(({ sortKey }) => sortKey);
    expect([...keys].sort()).toEqual(keys);
    const numbers = made.map(({ number }) => number ?? 0);
    expect([...numbers].sort((a, b) => a - b)).toEqual(numbers);
  });

  it("puts a sub-issue under its parent", async () => {
    const { id, plan } = await done("issueyard_add_issue", {
      project: "API",
      title: "Write the query",
      parent: "API-2",
    });
    expect(plan.lines.at(-1)).toEqual({
      label: "Sub-issue of",
      after: "API-2 Search is slow",
    });
    expect((await stateOf<IssueState>(id)).parentId).toBe(slow);
    await expect(
      propose(ctxFor([alice]), "issueyard_add_issue", {
        project: "WEB",
        title: "Elsewhere",
        parent: "API-2",
      }),
    ).rejects.toThrow("it has to be in WEB too");
  });

  it("says in words what is missing or wrong", async () => {
    const wrong: [Values, string][] = [
      [{ title: "X" }, "Say which project it goes into: API (API), WEB (WEB)"],
      [{ title: "X", project: "SEC" }, "There is no project “SEC”"],
      [{ title: " ", project: "API" }, "needs a title"],
      [{ title: "X", project: "API", labels: ["urgent"] }, "no label “urgent”"],
      [{ title: "X", project: "API", assignees: ["Zoe"] }, "called “Zoe”"],
      [{ title: "X", project: "API", due_date: "Friday" }, "has to be a day"],
      [
        {
          title: "X",
          project: "API",
          start_date: "2027-02-02",
          due_date: "2027-02-01",
        },
        "due before it starts",
      ],
      [
        { title: "X", project: "API", description: "x".repeat(20_001) },
        "up to 20,000 letters",
      ],
    ];
    for (const [args, why] of wrong)
      await expect(
        propose(ctxFor([alice]), "issueyard_add_issue", args),
      ).rejects.toThrow(why);
  });

  it("shows all of a long description", async () => {
    const description = "word ".repeat(900).trim();
    const plan = await propose(ctxFor([alice]), "issueyard_add_issue", {
      project: "API",
      title: "Long",
      description,
    });
    const pieces = plan.lines.filter((line) =>
      line.label.startsWith("Description"),
    );
    expect(pieces).toHaveLength(3);
    expect(pieces.map(({ after }) => after).join("")).toBe(description);
  });
});

describe("changing issues", () => {
  it("changes fields, with what was there before, and once", async () => {
    const project = await stateOf<ProjectState>(api);
    const closed = project.statuses.find(
      ({ category }) => category === "COMPLETED",
    )!;
    const { statusId } = await stateOf<IssueState>(login);
    const before = project.statuses.find(({ id }) => id === statusId)!;
    const args = {
      issue: "API-1",
      status: "completed",
      priority: "urgent",
      add_assignees: ["Alice"],
      remove_assignees: ["Bob"],
      add_labels: ["bug"],
      due_date: "2027-03-01",
    };
    const { plan, answer, changeId } = await done(
      "issueyard_update_issue",
      args,
    );
    expect(plan.touches).toEqual([login]);
    expect(plan.lines).toEqual([
      { label: "Issue", after: "API-1 Login fails" },
      { label: "Status", before: before.name, after: closed.name },
      { label: "Priority", before: "none", after: "urgent" },
      { label: "Assigned to", before: "Bob", after: "Alice" },
      { label: "Labels", before: "none", after: "bug" },
      { label: "Due", before: "none", after: "2027-03-01" },
    ]);
    expect(answer.text).toContain("Changed API-1");
    expect(await stateOf<IssueState>(login)).toMatchObject({
      statusId: closed.id,
      priority: "URGENT",
      dueDate: "2027-03-01",
      assignees: [{ address: alice.address.toLowerCase() }],
    });
    // The Switchboard signed it; the webhooks still learn who asked for it.
    expect(behind(actionIds(changeId, "change", 1)[0])).toEqual({
      address: alice.address.toLowerCase(),
      through: "through the bot Helper",
    });
    // And the history keeps it, also after a restart.
    const [signed] = await until(
      async () =>
        (
          (await ctxFor([alice]).ask(
            "issueyard",
            `query ($w: PHID!, $id: PHID!) { issueSignedFor(workspaceId: $w, issueId: $id) { actionId address through } }`,
            { w: workspace.workspaceId, id: login },
          )) as { issueSignedFor: unknown[] }
        ).issueSignedFor,
      (rows) => rows.length > 0,
      10_000,
    );
    expect(signed).toEqual({
      actionId: actionIds(changeId, "change", 1)[0],
      address: alice.address.toLowerCase(),
      through: "through the bot Helper",
    });
    expect(await tell("issueyard_issue", { issue: "API-1" })).toContain(
      `Alice (through the bot Helper) set the status to ${closed.name}`,
    );
    // The same change again isn't made again.
    expect(
      (
        await carryOut(
          tracker,
          ctxFor([alice]),
          "issueyard_update_issue",
          plan,
          changeId,
          ALICE,
        )
      ).text,
    ).toBe("That was done already.");
    await expect(
      propose(ctxFor([alice]), "issueyard_update_issue", args),
    ).rejects.toThrow("nothing to change");
  });

  it("isn't done when the issue changed since", async () => {
    const ctx = ctxFor([alice]);
    const args = { issue: "API-2", priority: "low" };
    const plan = await propose(ctx, "issueyard_update_issue", args);
    await run(slow, Issue.actions.setPriority({ priority: "HIGH", at: at() }));
    await expect(
      carryOut(tracker, ctx, "issueyard_update_issue", plan, "late", ALICE),
    ).rejects.toThrow("changed in Issueyard since it was shown");
    expect((await stateOf<IssueState>(slow)).priority).toBe("HIGH");
  });

  it("rewrites a description only as it was shown", async () => {
    const { plan } = await done("issueyard_rewrite_description", {
      issue: "API-2",
      description: "Takes 8 seconds.",
    });
    expect(plan.lines[1]).toEqual({
      label: "Description",
      before: "none",
      after: "Takes 8 seconds.",
    });
    expect((await stateOf<IssueState>(slow)).description).toBe(
      "Takes 8 seconds.",
    );
  });

  it("comments with who asked under it", async () => {
    await done(
      "issueyard_comment",
      { issue: "API-2", comment: "It is the join." },
      { by: BOB },
    );
    const { comments } = await stateOf<IssueState>(slow);
    expect(comments.at(-1)).toMatchObject({
      body: "It is the join.\n\n— Bob, through the bot Helper",
      author: { label: "Bob, through the bot Helper" },
    });
  });

  it("relates issues, and keeps being blocked where the app does", async () => {
    const { id } = await done("issueyard_add_issue", {
      project: "API",
      title: "Upgrade the database",
    });
    await indexed(id);
    const { plan } = await done("issueyard_relate_issues", {
      issue: "API-2",
      how: "blocked_by",
      other: id,
    });
    expect(plan.touches).toEqual([id]);
    expect((await stateOf<IssueState>(id)).relations).toMatchObject([
      { kind: "BLOCKS", targetIssueId: slow },
    ]);
    await expect(
      propose(ctxFor([alice]), "issueyard_relate_issues", {
        issue: "API-2",
        how: "relates",
        other: "SEC-1",
      }),
    ).rejects.toThrow("There is no issue “SEC-1”");
  });
});

describe("what the app fills in as well", () => {
  let plan: string;
  const issueOf = (id: string) => stateOf<IssueState>(id);

  beforeAll(async () => {
    plan = await tracker.createProject(alice, workspace, "PLN");
    const { features, automation } = await stateOf<ProjectState>(plan);
    await run(
      plan,
      Project.actions.setFeatures({
        features: { ...features, cycles: true, subIssues: true },
        at: at(),
      }),
      Project.actions.setAutomation({
        automation: { ...automation, closeChildrenWhenParentCloses: true },
        at: at(),
      }),
      ...[
        ["now", "Winter", "2020-01-01", "2999-01-01"],
        ["then", "Spring", "2999-01-02", "2999-02-01"],
      ].map(([id, name, startDate, endDate]) =>
        Project.actions.addCycle({ id, name, startDate, endDate, at: at() }),
      ),
    );
  });

  const add = async (args: Values) => {
    const { id } = await done("issueyard_add_issue", {
      project: "PLN",
      ...args,
    });
    await indexed(id, "PLN");
    return id;
  };

  it("puts an issue into a cycle, and shows the one it takes from its parent", async () => {
    const parent = await add({ title: "Launch", cycle: "active" });
    expect((await issueOf(parent)).cycleId).toBe("now");
    const child = await done("issueyard_add_issue", {
      project: "PLN",
      title: "Write to the press",
      parent,
    });
    expect(child.plan.lines).toContainEqual({
      label: "Cycle",
      after: "Winter",
    });
    expect((await issueOf(child.id)).cycleId).toBe("now");
    const { plan: moved } = await done("issueyard_update_issue", {
      issue: child.id,
      cycle: "spring",
    });
    expect(moved.lines).toContainEqual({
      label: "Cycle",
      before: "Winter",
      after: "Spring",
    });
    expect((await issueOf(child.id)).cycleId).toBe("then");
    await expect(
      propose(ctxFor([alice]), "issueyard_update_issue", {
        issue: child.id,
        cycle: "Autumn",
      }),
    ).rejects.toThrow("There are: Winter (active), Spring (upcoming)");
  });

  it("puts an issue under another one, but in no circle and not too deep", async () => {
    const chain = [await add({ title: "Level 1" })];
    const loose = await add({ title: "Loose" });
    const under = (issue: string, parent: string) =>
      propose(ctxFor([alice]), "issueyard_update_issue", { issue, parent });
    await done("issueyard_update_issue", { issue: loose, parent: chain[0] });
    expect((await issueOf(loose)).parentId).toBe(chain[0]);
    await until(
      () => tell("issueyard_issue", { issue: chain[0] }),
      (text) => text.includes("Sub-issue: "),
      10_000,
    );
    await expect(under(chain[0], loose)).rejects.toThrow("lies under it");
    await expect(under(loose, loose)).rejects.toThrow("is PLN-");
    // Closing the one above closes what is under it: the project says so.
    const closing = await propose(ctxFor([alice]), "issueyard_update_issue", {
      issue: chain[0],
      status: "completed",
    });
    expect(closing.lines.at(-1)).toEqual({
      label: "Then",
      after: "Its open sub-issues are closed too",
    });
    // Without that setting they stay as they are, and the card says so.
    const { automation } = await stateOf<ProjectState>(plan);
    const closes = (closeChildrenWhenParentCloses: boolean) =>
      run(
        plan,
        Project.actions.setAutomation({
          automation: { ...automation, closeChildrenWhenParentCloses },
          at: at(),
        }),
      );
    await closes(false);
    const leaving = async (status: string) =>
      (
        await propose(ctxFor([alice]), "issueyard_update_issue", {
          issue: chain[0],
          status,
        })
      ).lines.at(-1);
    expect(await leaving("completed")).toEqual({
      label: "Still open",
      after: "1 sub-issue",
    });
    expect(await leaving("canceled")).toMatchObject({ label: "Status" });
    await closes(true);
    // By their ids, which the index needn't know yet.
    for (let level = 2; level <= 8; level++) {
      const { id } = await done("issueyard_add_issue", {
        project: "PLN",
        title: `Level ${level}`,
        parent: chain.at(-1),
      });
      chain.push(id);
    }
    await expect(
      propose(ctxFor([alice]), "issueyard_add_issue", {
        project: "PLN",
        title: "Level 9",
        parent: chain.at(-1),
      }),
    ).rejects.toThrow("more than 8 levels");
    await done("issueyard_update_issue", { issue: loose, parent: "none" });
    expect((await issueOf(loose)).parentId).toBeNull();
  }, 60_000);

  it("mentions whom a comment is for, as the app's editor does", async () => {
    const { plan: card } = await done("issueyard_comment", {
      issue: "API-2",
      comment: "Can you look?",
      mention: ["Bob"],
    });
    expect(card.lines).toContainEqual({ label: "Mentions", after: "Bob" });
    const { body } = (await issueOf(slow)).comments.at(-1)!;
    expect(body).toBe(
      `[@Bob](mention:${bob.address.toLowerCase()})\n\nCan you look?\n\n— Alice, through the bot Helper`,
    );
    await expect(
      propose(ctxFor([alice]), "issueyard_comment", {
        issue: "API-2",
        comment: "And you?",
        mention: ["Zoe"],
      }),
    ).rejects.toThrow("called “Zoe”");
  });

  it("goes on telling of an issue until its number is there", async () => {
    const [id, unknown] = [await add({ title: "Numbered" }), generateId()];
    // An older Power Chat takes the offer without this.
    const { follow } = CHANGES.find(
      ({ name }) => name === "issueyard_add_issue",
    ) as { follow: NonNullable<BotChange["follow"]> };
    expect(await follow({ ids: [id] }, ctxFor([alice]))).toEqual({
      state: "WELL",
      text: expect.stringMatching(/^Added as PLN-\d+: Numbered\.$/) as unknown,
    });
    expect(await follow({ ids: [id, unknown] }, ctxFor([alice]))).toMatchObject(
      { state: "WAITING" },
    );
    await expect(follow({ ids: [id] }, ctxFor([alice, eve]))).rejects.toThrow();
  });

  it("answers in the 500 letters that a chat shows, with what is still to come", async () => {
    const title = "Long ".repeat(100).trim();
    const { answer, id } = await done("issueyard_add_issue", {
      project: "PLN",
      title,
    });
    expect(answer.text.length).toBeLessThanOrEqual(500);
    await indexed(id, "PLN");
    const { answer: changed } = await done("issueyard_update_issue", {
      issue: id,
      title: `${title.slice(0, 490)} again`,
      priority: "high",
    });
    expect(changed.text).toMatch(/…, Priority high/);
    expect(changed.text.length).toBeLessThanOrEqual(500);

    const { follow } = CHANGES.find(
      ({ name }) => name === "issueyard_add_issue",
    ) as { follow: NonNullable<BotChange["follow"]> };
    // The index doesn't know it yet: no "1 issues", and no empty list.
    const { text } = await follow({ ids: [generateId()] }, ctxFor([alice]));
    expect(text).toMatch(/^Added the issue\. /);
  });

  it("says that a duplicate stays open, and how to close it", async () => {
    const [first, second] = [
      await add({ title: "Twice" }),
      await add({ title: "Twice again" }),
    ];
    const { answer } = await done("issueyard_relate_issues", {
      issue: second,
      how: "duplicate_of",
      other: first,
    });
    expect(answer.text).toMatch(/PLN-\d+ is still open: .* status Canceled\.$/);
  });
});

describe("what lists sort out", () => {
  it("statuses by name, labels, dates and what comes first", async () => {
    const made = await done("issueyard_add_issues", {
      project: "WEB",
      issues: [
        { title: "Due early", due_date: "2027-05-01", priority: "low" },
        { title: "Due later", due_date: "2027-05-31", priority: "urgent" },
      ],
    });
    for (const { id } of made.answer.documents) await indexed(id, "WEB");
    const list = (args: Values) =>
      tell("issueyard_issues", { project: "WEB", ...args });
    const both = await list({ due_from: "2027-05-01", due_to: "2027-05-31" });
    expect(both).toContain("2 issues:");
    expect(await list({ due_from: "2027-05-02" })).not.toContain("Due early");
    expect(await list({ due_to: "2027-05-30" })).not.toContain("Due later");
    const first = await list({ sort: "priority", due_from: "2027-05-01" });
    expect(first.indexOf("Due later")).toBeLessThan(first.indexOf("Due early"));
    const project = await stateOf<ProjectState>(web);
    const usual = project.statuses.find(
      (one) => one.category === "UNSTARTED" && one.isDefault,
    )!;
    expect(await list({ status: usual.name })).toContain("Due early");
    const labelled = await done("issueyard_add_issue", {
      project: "API",
      title: "With a label",
      labels: ["feature"],
    });
    await indexed(labelled.id);
    const features = await tell("issueyard_issues", { label: "Feature" });
    expect(features).toContain("With a label");
    expect(features).not.toContain("Due early");
  });
});

describe("when something goes wrong halfway", () => {
  /** Carries a change out, but its `nth` batch of actions never arrives. */
  async function stopped(
    name: string,
    args: Values,
    changeId: string,
    nth: number,
  ) {
    const ctx = ctxFor([alice]);
    const plan = await propose(ctx, name, args);
    const change = changeAs(tracker, alice.address.toLowerCase());
    let batches = 0;
    const run = offerHere()
      .changes!.find((one) => one.name === name)!
      .run(plan.todo, {
        ...ctx,
        changeId,
        by: { bot: "Helper", owner: "Alice", ...ALICE },
        change: (subgraph, mutation, values) => {
          if (mutation.includes("executeBatch")) batches += 1;
          return mutation.includes("executeBatch") && batches === nth
            ? Promise.reject(new Error("it stopped"))
            : change(subgraph, mutation, values);
        },
      });
    return { ctx, plan, run };
  }

  it("finishes an issue that was only made, instead of a second one", async () => {
    const name = "issueyard_add_issue";
    const args = { project: "API", title: "Halfway" };
    const { ctx, plan, run } = await stopped(name, args, "halfway", 1);
    await expect(run).rejects.toThrow("it stopped");
    const count = async () =>
      (
        await tracker.switchboard.client.read.drives.listNodes(
          workspace.driveId,
          undefined,
          { cursor: "", limit: 100 },
        )
      ).results.length;
    const before = await count();
    const again = await carryOut(tracker, ctx, name, plan, "halfway", ALICE);
    expect(again.text).toMatch(/^Added as API-\d+: Halfway\.$/);
    expect(await count()).toBe(before);
  });

  it("says which of a list were added", async () => {
    const { run } = await stopped(
      "issueyard_add_issues",
      { project: "WEB", issues: [{ title: "One" }, { title: "Two" }] },
      "part",
      2,
    );
    await expect(run).rejects.toThrow(/^Only 1 of 2 were added: WEB-\d+\./);
  });
});

describe("an issue synced with GitHub", () => {
  it("keeps what is synced from the bot, and comments stay here", async () => {
    const project = await tracker.createProject(alice, workspace, "GIT");
    const { statuses } = await stateOf<ProjectState>(project);
    const intakeStatusId = statuses.find(
      ({ category }) => category === "UNSTARTED",
    )!.id;
    const repository = generateId();
    await run(
      project,
      Project.actions.addRepository({
        repository: {
          id: repository,
          host: "github.com",
          githubRepoId: 1,
          owner: "acme",
          name: "app",
          connectionId: generateId(),
          syncMode: "TWO_WAY",
          intakeStatusId,
          isDefault: true,
          publishNewIssues: true,
        },
        at: at(),
      }),
    );
    const id = await tracker.createIssue(workspace, project, "From GitHub");
    const title = "From GitHub";
    await run(
      id,
      Issue.actions.linkGithubIssue({
        repositoryId: repository,
        githubRepoId: 1,
        owner: "acme",
        name: "app",
        number: 7,
        nodeId: "node",
        url: "https://github.com/acme/app/issues/7",
        state: "OPEN",
        remoteUpdatedAt: at(),
        base: { title, bodyHash: "", labels: [], assignees: [], state: "OPEN" },
        keep: "LOCAL",
        remote: {
          title,
          description: "",
          labelIds: [],
          assignees: [],
          statusId: intakeStatusId,
        },
        at: at(),
      }),
    );
    await indexed(id, "GIT");
    const ctx = ctxFor([alice]);
    for (const args of [{ title: "Other" }, { status: "completed" }])
      await expect(
        propose(ctx, "issueyard_update_issue", { issue: id, ...args }),
      ).rejects.toThrow("is synced with GitHub");
    // Its repository belongs to this project.
    await expect(
      propose(ctx, "issueyard_move_issue", { issue: id, project: "API" }),
    ).rejects.toThrow("stay in the project of their repository");
    await done("issueyard_update_project", {
      project: "GIT",
      add_labels: ["bug"],
    });
    await expect(
      propose(ctx, "issueyard_update_project", {
        project: "GIT",
        rename: [{ what: "label", from: "bug", to: "defect" }],
      }),
    ).rejects.toThrow("are synced with GitHub");
    await done("issueyard_update_issue", { issue: id, priority: "high" });
    const { plan } = await done("issueyard_comment", {
      issue: id,
      comment: "Only here.",
    });
    expect(plan.lines.at(-1)).toEqual({
      label: "GitHub",
      after: "Stays in Issueyard",
    });
    expect((await stateOf<IssueState>(id)).comments.at(-1)).toMatchObject({
      internal: true,
    });
    const added = await done("issueyard_add_issue", {
      project: "GIT",
      title: "New",
    });
    expect(added.plan.lines.at(-1)?.label).toBe("GitHub");
    expect(added.answer.text).toContain("a member can publish it");
  });
});

describe("who may change", () => {
  const args = { project: "API", title: "Not like this" };

  it("not a bot that belongs to a guest, but it may comment", async () => {
    const ctx = ctxFor([gina, alice]);
    await expect(propose(ctx, "issueyard_add_issue", args)).rejects.toThrow(
      "Guests can read and comment",
    );
    await done(
      "issueyard_comment",
      { issue: "API-2", comment: "Same here." },
      { ctx, by: { asker: "Gina", decided: "Gina" } },
    );
  });

  it("not with a guest's yes, or that of somebody unknown", async () => {
    const ctx = ctxFor([alice, gina]);
    const plan = await propose(ctx, "issueyard_add_issue", args);
    const before = await issueCount();
    for (const decided of ["Gina", "Somebody"])
      await expect(
        carryOut(tracker, ctx, "issueyard_add_issue", plan, "guest", {
          asker: "Alice",
          decided,
        }),
      ).rejects.toThrow(`${decided} may not change this in Issueyard`);
    expect(await issueCount()).toBe(before);
  });

  it("what a guest asked for and a member allowed is by the member", async () => {
    const { id } = await done(
      "issueyard_add_issue",
      { project: "API", title: "A guest's wish" },
      {
        ctx: ctxFor([alice, gina, bob]),
        by: { asker: "Gina", decided: "Bob" },
      },
    );
    expect((await stateOf<IssueState>(id)).createdBy).toMatchObject({
      address: bob.address.toLowerCase(),
      label: "through the bot Helper, asked by Gina",
    });
  });

  it("not once the owner of the bot lost the role in between", async () => {
    const ctx = ctxFor([bob, alice]);
    const plan = await propose(ctx, "issueyard_add_issue", args);
    const group = await tracker.switchboard.client.read.getDocumentModelModule(
      "powerhouse/reactor-group",
    );
    const { addMember, removeMember } = group.actions as Record<
      string,
      (input: object) => Action
    >;
    const address = bob.address.toLowerCase();
    await run(workspace.rosters.members, removeMember({ address }));
    try {
      await expect(
        carryOut(tracker, ctx, "issueyard_add_issue", plan, "lost", ALICE),
      ).rejects.toThrow(/isn't in this Issueyard|holds no Issueyard/);
    } finally {
      await run(workspace.rosters.members, addMember({ address }));
    }
  });

  it("not an archived issue, except by a comment", async () => {
    const { id } = await done("issueyard_add_issue", {
      project: "API",
      title: "Put away",
    });
    await run(id, Issue.actions.archive({ at: at() }));
    await expect(
      propose(ctxFor([alice]), "issueyard_update_issue", {
        issue: id,
        priority: "low",
      }),
    ).rejects.toThrow("is archived");
    await done("issueyard_comment", { issue: id, comment: "For later." });
  });

  it("not in an archived project", async () => {
    const old = await tracker.createProject(alice, workspace, "OLD");
    await run(old, Project.actions.archiveProject({ at: at() }));
    await expect(
      propose(ctxFor([alice]), "issueyard_add_issue", {
        project: "OLD",
        title: "X",
      }),
    ).rejects.toThrow("The project OLD is archived");
  });
});

// Last: the workspace is another Switchboard's from here on.
describe("a workspace of another Switchboard", () => {
  it("can be read, and says why nothing can be changed", async () => {
    const ctx = ctxFor([alice]);
    const { appKey } = (await stateOf<WorkspaceState>(workspace.workspaceId))
      .switchboard;
    const args = { project: "API", title: "Too late" };
    const plan = await propose(ctx, "issueyard_add_issue", args);
    await run(
      workspace.workspaceId,
      Workspace.actions.setSwitchboard({
        switchboard: { address: null, appKey: "did:key:another", url: null },
        at: at(),
      }),
    );
    const { switchboard } = await stateOf<WorkspaceState>(
      workspace.workspaceId,
    );
    expect(switchboard.appKey).not.toBe(appKey);
    const why = "run by another Switchboard";
    for (const name of ["issueyard_add_issue", "issueyard_comment"])
      await expect(
        propose(ctx, name, { ...args, issue: "API-2", comment: "x" }),
      ).rejects.toThrow(why);
    await expect(
      carryOut(tracker, ctx, "issueyard_add_issue", plan, "moved", ALICE),
    ).rejects.toThrow(why);
    expect(await tell("issueyard_issue", { issue: "API-2" }, ctx)).toContain(
      "Search is slow",
    );
  });
});
