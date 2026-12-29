// 11 "Webhooks": what arrives, for whom, and how often.
import {
  ALICE,
  AT,
  BOB,
  BOT_ADDRESS,
  BOT_KEY,
  CAROL,
  AGENT_KEY,
  PROJECT,
  WORKSPACE,
} from "../../../tests/harness/notifier/world.js";
import {
  webhookWorld,
  type WebhookWorld,
} from "../../../tests/harness/webhooks/index.js";
import { noteAsker, noteBehind } from "../../shared/index.js";
import {
  createWebhook,
  listWebhooks,
  pauseWebhook,
  updateWebhook,
} from "../api.js";
import { EVENTS } from "../schema.js";

let w: WebhookWorld;
beforeEach(async () => {
  w = await webhookWorld();
});
afterEach(() => w.end());

const link = (title = "Fix login redirect", number = 13) =>
  `[API-${number} ${title}](https://issues.example/acme/issue/API-${number})`;
/** What happened, without the line that says what the issue is now. */
const happened = () =>
  w.service.texts().map((text) => {
    const [first, facts, ...more] = text.split("\n");
    // One that is gone has no such line, nor has what was left out.
    if (facts !== undefined) expect(facts).toMatch(/^API( · |$)/);
    return [first, ...more].join("\n");
  });
const RESTRICTED = { allProjects: false, projectIds: [PROJECT] };

describe("messages", () => {
  it("tells of a new issue once, with the number and the fields it got meanwhile", async () => {
    await w.add();
    await w.create(ALICE, {
      priority: "HIGH",
      dueDate: "2027-01-05",
      assignees: [{ address: BOB }],
      description: "After **signing in**\n\n- you land on the wrong page",
    });
    await w.pass(1_000);
    expect(w.service.received).toEqual([]);
    await w.pass();
    await w.pass(60_000);
    expect(w.service.texts()).toEqual([
      `**Alice** created ${link()}\nAPI · Todo · High priority · Due Jan 5, 2027 · Assigned to Bob\n> After signing in you land on the wrong page`,
    ]);
  });

  it("waits for the number of a new issue, and not for ever", async () => {
    await w.add();
    const entry = await w.told(
      await w.issue(
        w.actions.issue.initIssue({
          projectId: PROJECT,
          title: "No number",
          description: "",
          revisionId: "r",
          statusId: "todo",
          sortKey: "a0",
          priority: "NONE",
          source: "NATIVE",
          at: AT,
        } as never),
        ALICE,
      ),
    );
    expect(entry.operation.error).toBeFalsy();
    await w.pass(20_000);
    expect(w.service.received).toEqual([]);
    await w.pass(12_000);
    expect(w.service.texts()).toEqual([
      "**Alice** created **No number**\nAPI · Todo",
    ]);
  });

  it("writes one line for each kind of change", async () => {
    await w.create();
    await w.pass(60_000);
    await w.add({ events: EVENTS });
    const { issue } = w.actions;
    await w.status("doing");
    await w.pass();
    await w.assign(BOB);
    await w.pass();
    await w.assign(ALICE);
    await w.pass();
    await w.comment("c-1", "Works **for me** now.\n\nThanks!", BOB);
    await w.pass();
    await w.issue(issue.setPriority({ priority: "URGENT", at: AT }), BOB);
    await w.pass();
    await w.issue(issue.setDates({ dueDate: "2027-01-05", at: AT }), BOB);
    await w.pass();
    await w.issue(issue.setDates({ dueDate: null, at: AT }), BOB);
    await w.pass();
    await w.status("done", ALICE, AGENT_KEY);
    await w.pass();
    await w.issue(issue.archive({ at: AT }), ALICE);
    await w.pass();
    expect(happened()).toEqual([
      `**Alice** moved ${link()} from Todo to **In Progress**`,
      `**Alice** assigned ${link()} to **Bob**`,
      `**Alice** assigned ${link()} to themselves`,
      `**Bob** commented on ${link()}\n> Works for me now. Thanks!`,
      `**Bob** set the priority of ${link()} to **Urgent**`,
      `**Bob** set the due date of ${link()} to **Jan 5, 2027**`,
      `**Bob** removed the due date of ${link()}`,
      `**Alice** moved ${link()} from In Progress to **Done**`,
      `**Alice** archived ${link()}`,
    ]);
  });

  it("tells what the bot of a chat did, and for whom", async () => {
    await w.add({ events: EVENTS });
    const { issue } = w.actions;
    const byBot = (action: Parameters<typeof w.issue>[0]) =>
      w.issue(action, BOT_ADDRESS, BOT_KEY);
    await w.create(
      BOT_ADDRESS,
      { createdBy: { address: ALICE, label: "through the bot Helper" } },
      BOT_KEY,
    );
    await w.pass(60_000);
    await byBot(
      issue.addComment({
        id: "c-1",
        body: "Any news?\n\n— Bob, through the bot Helper",
        internal: false,
        actorLabel: "Bob, through the bot Helper",
        at: AT,
      }),
    );
    await w.pass();
    await byBot(issue.setPriority({ priority: "HIGH", at: AT }));
    await w.pass();
    const noted = issue.setPriority({ priority: "LOW", at: AT });
    noteBehind([noted.id], { address: BOB, through: "through the bot Helper" });
    await byBot(noted);
    await w.pass();
    const texts = happened();
    expect(texts[0]).toMatch(/^\*\*Alice\*\* created /);
    expect(w.service.texts()[0]).toMatch(/ · through the bot Helper\n?/);
    expect(texts.slice(1)).toEqual([
      `**Bob** commented on ${link()}\n> Any news?`,
      `The priority of ${link()} was set to **High**`,
      `**Bob** set the priority of ${link()} to **Low**`,
    ]);
  });

  it("names whoever was logged in for a change without a signature", async () => {
    await w.create();
    await w.pass(60_000);
    await w.add({ events: EVENTS });
    const unsigned = (action: Parameters<typeof w.issue>[0]) =>
      w.issue(action, BOT_ADDRESS, BOT_KEY);
    noteAsker(w.issueId, "SET_PRIORITY", BOB);
    await unsigned(w.actions.issue.setPriority({ priority: "HIGH", at: AT }));
    await w.pass();
    noteAsker(w.issueId, "ADD_COMMENT", ALICE);
    await unsigned(
      w.actions.issue.addComment({
        id: "c-1",
        body: "Fixed",
        internal: false,
        at: AT,
      }),
    );
    await w.pass();
    expect(happened()).toEqual([
      `**Bob** set the priority of ${link()} to **High**`,
      `**Alice** commented on ${link()}\n> Fixed`,
    ]);
  });

  it("makes one message of quick changes by one person, and another for somebody else's", async () => {
    await w.create();
    await w.pass(60_000);
    await w.add({ events: EVENTS });
    await w.status("doing");
    await w.pass(2_000);
    await w.assign(BOB);
    await w.pass(2_000);
    await w.issue(
      w.actions.issue.setPriority({ priority: "HIGH", at: AT }),
      ALICE,
    );
    await w.status("done");
    await w.comment("c-1", "On it", BOB);
    await w.comment("c-2", "Done soon", BOB);
    expect(w.service.received).toEqual([]);
    await w.pass();
    expect(happened()).toEqual([
      `**Alice** updated ${link()}: status Todo → **Done**, assigned to **Bob**, priority **High**`,
      `**Bob** wrote 2 comments on ${link()}\n> On it\n> Done soon`,
    ]);
  });

  it("doesn't put a message off for as long as somebody goes on", async () => {
    await w.create();
    await w.pass(60_000);
    await w.add();
    for (let i = 0; i < 9; i += 1) {
      await w.status(i % 2 ? "done" : "doing");
      await w.pass(4_000);
    }
    expect(w.service.received).toHaveLength(1);
  });

  it("says nothing of a change that was taken back", async () => {
    await w.create();
    await w.pass(60_000);
    await w.add();
    await w.status("done");
    await w.status("todo");
    await w.assign(BOB);
    await w.issue(
      w.actions.issue.removeAssignee({ address: BOB, at: AT }),
      ALICE,
    );
    await w.pass();
    expect(w.service.received).toEqual([]);
  });

  it("tells only of what is ticked, and only of done ones when asked", async () => {
    await w.create();
    await w.pass(60_000);
    await w.add({ events: ["STATUS_CHANGED"], onlyDone: true });
    await w.status("doing");
    await w.assign(BOB);
    await w.pass();
    expect(w.service.received).toEqual([]);
    await w.status("done");
    await w.pass();
    expect(happened()).toEqual([
      `**Alice** moved ${link()} from In Progress to **Done**`,
    ]);
  });

  it("keeps deleting and archiving to itself unless it is ticked", async () => {
    await w.create();
    await w.pass(60_000);
    await w.add();
    await w.issue(w.actions.issue.archive({ at: AT }), ALICE);
    await w.pass();
    expect(w.service.received).toEqual([]);

    await w.add({ events: ["REMOVED"] });
    const { issueId } = w;
    w.forget(issueId);
    noteBehind([issueId], { address: BOB });
    await w.told({
      operation: {
        id: "gone",
        index: 0,
        skip: 0,
        hash: "",
        timestampUtcMs: w.clock.iso(),
        action: {
          id: "gone",
          type: "DELETE_DOCUMENT",
          input: { documentId: issueId },
          scope: "document",
          timestampUtcMs: w.clock.iso(),
        },
      },
      context: {
        documentId: issueId,
        documentType: "issueyard/issue",
        scope: "document",
        branch: "main",
        ordinal: 99,
      },
    });
    await w.pass();
    expect(happened()).toEqual([
      "**Bob** deleted **API-13 Fix login redirect**",
    ]);
  });

  it("leaves internal comments out unless they are ticked", async () => {
    await w.create();
    await w.pass(60_000);
    const { id } = await w.add();
    await w.comment("c-1", "The customer is angry", BOB, { internal: true });
    await w.pass();
    expect(w.service.received).toEqual([]);
    await updateWebhook(WORKSPACE, id, { internalComments: true }, ALICE);
    await w.comment("c-2", "Still angry", BOB, { internal: true });
    await w.pass();
    expect(happened()).toEqual([
      `**Bob** wrote an internal comment on ${link()}\n> Still angry`,
    ]);
  });
});

describe("nothing old and nothing twice", () => {
  it("sends nothing for what comes again, whichever processor or server brings it", async () => {
    await w.add();
    const created = await w.create();
    const moved = await w.status("doing");
    const said = await w.comment("c-1", "Hello", ALICE);
    await w.pass();
    expect(w.service.received).toHaveLength(1);
    const other = w.makeEngine();
    await Promise.all(
      [w.engine, other].map((engine) =>
        engine.onOperations([created, moved, said]),
      ),
    );
    // The same operation under a later index, as a merge brings it.
    await w.told({
      ...said,
      operation: { ...said.operation, index: said.operation.index + 7 },
    });
    await w.pass(60_000);
    expect(w.service.received).toHaveLength(1);
  });

  it("counts an operation once when two servers get it at the same moment", async () => {
    await w.create();
    await w.pass(60_000);
    await w.add();
    w.engine.onOperations = () => Promise.resolve([]);
    const entry = await w.status("done");
    await Promise.all(
      [w.makeEngine(), w.makeEngine()].map((engine) =>
        engine.onOperations([entry]),
      ),
    );
    await w.pass();
    expect(w.service.received).toHaveLength(1);
  });

  it("tells a new webhook, or one that goes on, nothing of before", async () => {
    await w.create();
    const { id } = await w.add();
    await w.pass();
    expect(w.service.received).toEqual([]);
    await pauseWebhook(WORKSPACE, id, true, ALICE);
    await w.status("doing");
    await w.pass(1_000);
    await pauseWebhook(WORKSPACE, id, false, ALICE);
    await w.pass(60_000);
    expect(w.service.received).toEqual([]);
  });

  it("is quiet about what GitHub had for long, and tells what is new there", async () => {
    await w.add();
    const github = (createdAt: string) => ({
      source: "GITHUB",
      createdAt,
      createdBy: { githubLogin: "octo" },
    });
    const { clock } = w;
    const bring = async (createdAt: string) => {
      w.another();
      const entry = await w.create(BOT_ADDRESS, github(createdAt), BOT_KEY);
      expect(entry.operation.error).toBeFalsy();
      await w.pass();
    };
    await bring("2024-05-01T00:00:00.000Z");
    expect(w.service.received).toEqual([]);
    await bring(clock.iso());
    expect(happened()).toEqual([
      `**octo on GitHub** created ${link(undefined, 14)}`,
    ]);
    const say = (id: string, at: string) =>
      w.issue(
        w.actions.issue.importRemoteComment({
          id,
          body: "From GitHub",
          internal: false,
          github: {
            commentId: 1,
            url: "https://github.com/a/b",
            authorLogin: "octo",
            syncedBodyHash: "h",
          },
          at,
        }),
        BOT_ADDRESS,
        BOT_KEY,
      );
    await say("g-1", "2024-05-01T00:00:00.000Z");
    await w.pass();
    expect(w.service.received).toHaveLength(1);
    await say("g-2", clock.iso());
    await w.pass();
    expect(happened()[1]).toBe(
      `**octo on GitHub** commented on ${link(undefined, 14)}\n> From GitHub`,
    );
  });

  it("leaves alone a workspace that belongs to another server", async () => {
    await w.end();
    w = await webhookWorld({ hostKey: "did:key:another" });
    await expect(w.add()).rejects.toMatchObject({ code: "WEBHOOK_NOT_FOUND" });
    await w.create();
    expect(
      await w.tables.selectFrom("webhook_issues").selectAll().execute(),
    ).toEqual([]);
  });

  it("tells a flood as thirty messages and one line for the rest", async () => {
    await w.add();
    for (let i = 0; i < 42; i += 1) {
      w.another();
      await w.create(ALICE, { title: `Issue ${i}` });
    }
    await w.pass();
    expect(w.service.received).toHaveLength(30);
    await w.pass(61_000);
    expect(happened().slice(30)).toEqual([
      "12 more changes aren't shown, because there were too many at once.",
    ]);
    await w.status("done");
    await w.pass();
    expect(w.service.received).toHaveLength(32);
  });
});

describe("rights", () => {
  it("stops with the role of whoever made it, until another admin takes it over", async () => {
    w.setRoster("admins", [BOB]);
    await w.create();
    await w.pass(60_000);
    const { id } = await w.add({}, BOB);
    await w.status("doing");
    await w.pass(1_000);
    await w.rosterOp("admins", "REMOVE_MEMBER", BOB, {
      address: BOT_ADDRESS,
      appKey: BOT_KEY,
    });
    await w.pass(60_000);
    expect(w.service.received).toEqual([]);
    expect(await listWebhooks(WORKSPACE, ALICE)).toMatchObject([
      { stopped: "MAKER_LEFT", madeBy: BOB },
    ]);

    expect(await updateWebhook(WORKSPACE, id, {}, ALICE)).toMatchObject({
      stopped: null,
      madeBy: ALICE,
    });
    await w.pass(60_000);
    expect(w.service.received).toEqual([]);
    await w.status("done");
    await w.pass();
    expect(w.service.received).toHaveLength(1);
  });

  it("doesn't deliver what waits once the role is gone", async () => {
    w.setRoster("admins", [BOB]);
    w.service.answer(() => ({ status: 503 }));
    const { id } = await w.add({}, BOB);
    await w.create();
    await w.pass();
    expect(w.service.received).toHaveLength(1);
    await w.rosterOp("admins", "REMOVE_MEMBER", BOB, {
      address: BOT_ADDRESS,
      appKey: BOT_KEY,
    });
    await w.pass(60_000);
    expect(w.service.received).toHaveLength(1);
    expect(await w.deliveries(id)).toMatchObject([
      {
        result: "FAILED",
        reason: "Whoever made the webhook isn't an admin any more.",
      },
    ]);
  });

  it("tells of a restricted project only when it was picked by name", async () => {
    w.restrict([ALICE]);
    await w.add();
    await w.create();
    await w.pass();
    expect(w.service.received).toEqual([]);
    await w.add(RESTRICTED);
    await w.status("done");
    await w.pass();
    expect(w.service.received).toHaveLength(1);
  });

  it("lets nobody pick a project they can't open, nor hear of it by one that somebody else picked", async () => {
    w.restrict([ALICE]);
    w.setRoster("admins", [BOB]);
    await expect(
      createWebhook(
        WORKSPACE,
        { name: "x", address: w.service.url, ...RESTRICTED },
        BOB,
      ),
    ).rejects.toMatchObject({ code: "PROJECT_NOT_FOUND" });
    const { id } = await w.add(RESTRICTED);
    await w.create();
    await w.pass();
    expect(w.service.received).toHaveLength(1);
    expect(await listWebhooks(WORKSPACE, BOB)).toMatchObject([
      { projectIds: [], hiddenProjects: 1 },
    ]);
    const { listDeliveries } = await import("../api.js");
    expect(await listDeliveries(WORKSPACE, id, BOB)).toMatchObject([
      { issueKey: null, issueId: null },
    ]);
    await expect(updateWebhook(WORKSPACE, id, {}, BOB)).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  });

  it("never names an e-mail address or a wallet", async () => {
    const { members } = w.workspace;
    Object.assign(members[0], { displayName: "alice@example.com" });
    await w.add({ form: "JSON" });
    await w.create(ALICE, { assignees: [{ address: CAROL }] });
    await w.comment("c-1", `Ask [@bob](mention:${BOB})`, ALICE);
    await w.pass();
    const [{ raw, body }] = w.service.received;
    expect(body.actor).toEqual({
      kind: "PERSON",
      name: "alice",
      handle: "alice",
    });
    expect(raw).not.toMatch(/example\.com"|0x[0-9a-f]{8}/i);
    expect((body.comments as { excerpt: string }[])[0].excerpt).toBe(
      "Ask @bob",
    );
  });
});

it("posts the project's colors and only the comments this channel may read", async () => {
  Object.assign(w.workspace.members[0], { displayName: "alice@example.com" });
  await w.create(ALICE, {
    labelIds: ["bug"],
    description: "Ask [@Bob](mention:" + BOB + ")",
    priority: "HIGH",
    assignees: [{ address: BOB }],
    dueDate: "2027-01-05",
  });
  await w.pass(60_000);
  const address = w.service.url + "/webhooks/" + "a".repeat(64) + "?wait=1";
  const { id } = await w.add({ address });
  await w.status("done");
  Object.assign(w.project, {
    statuses: [
      { id: "todo", name: "Todo", category: "UNSTARTED", color: "#abc" },
      { id: "done", name: "Done", category: "COMPLETED", color: "#112233" },
    ],
    labels: [{ id: "bug", name: "Bug", color: "#f00" }],
  });
  await w.comment("one", "Secret", ALICE, { internal: true });
  await w.pass();
  const url = "https://issues.example/acme/issue/API-13";
  const done = { mark: "Done", icon: "COMPLETED", color: "#112233" };
  const [first] = w.service.received;
  expect(first.raw).not.toMatch(/alice@example|0x[0-9a-f]{8}|Secret|a{64}/i);
  expect(first.body.text).toContain("Labels: Bug");
  expect(first.body.card).toEqual({
    line: [
      { strong: "alice" },
      " moved ",
      { link: "API-13 Fix login redirect", url },
      " from ",
      { mark: "Todo", icon: "UNSTARTED", color: "#abc" },
      " to ",
      done,
    ],
    facts: [
      { name: "Status", value: [done] },
      {
        name: "Priority",
        value: [{ mark: "High", icon: "HIGH", color: "#f97316" }],
      },
      { name: "Project", value: ["API"] },
      { name: "Assigned to", value: ["Bob"] },
      { name: "Due", value: ["Jan 5, 2027"] },
      { name: "Labels", value: [{ mark: "Bug", color: "#f00" }] },
    ],
    quotes: [{ name: "Description", text: "Ask @Bob" }],
    open: { name: "Open in Issueyard", url },
  });
  await updateWebhook(WORKSPACE, id, { internalComments: true }, ALICE);
  await w.comment("two", "Yes", ALICE);
  await w.comment("three", "Internal", ALICE, { internal: true });
  await w.pass();
  const second = w.service.received[1].body.card;
  expect(second).toMatchObject({
    facts: expect.arrayContaining([{ name: "Comments", value: ["1"] }]),
    quotes: [
      { name: "New comment", text: "Yes" },
      { name: "New internal comment", text: "Internal" },
      { name: "Description", text: "Ask @Bob" },
    ],
  });
});

it("attributes bot-triggered automatic steps to Issueyard or GitHub, and person-triggered ones to that person", async () => {
  await w.create();
  await w.pass(60_000);
  await w.add({ events: EVENTS });
  const { issue } = w.actions;

  const botAuto = issue.setStatus({
    statusId: "done",
    sortKey: "a0",
    at: AT,
  });
  noteBehind([botAuto.id], {
    through: "through an automatic step",
    address: BOT_ADDRESS,
    appKey: BOT_KEY,
    automatic: true,
  });
  await w.issue(botAuto, BOT_ADDRESS, BOT_KEY);
  await w.pass();

  const prAuto = issue.setStatus({
    statusId: "doing",
    sortKey: "a1",
    reason: "PR_MERGED",
    at: AT,
  } as never);
  noteBehind([prAuto.id], {
    through: "through an automatic step",
    address: BOT_ADDRESS,
    appKey: BOT_KEY,
    automatic: true,
  });
  await w.issue(prAuto, BOT_ADDRESS, BOT_KEY);
  await w.pass();

  const humanAuto = issue.setStatus({
    statusId: "done",
    sortKey: "a2",
    at: AT,
  });
  noteBehind([humanAuto.id], {
    through: "through an automatic step",
    address: ALICE,
    appKey: null,
    automatic: true,
  });
  await w.issue(humanAuto, BOT_ADDRESS, BOT_KEY);
  await w.pass();

  expect(happened()).toEqual([
    `${link()} was moved from Todo to **Done**`,
    `**GitHub** moved ${link()} from Done to **In Progress**`,
    `**Alice** moved ${link()} from In Progress to **Done**`,
  ]);
  expect(w.service.texts()[2]).toContain("through an automatic step");
});

it("ignores the bot signer on deletion and falls back to deleterOf or Issueyard", async () => {
  await w.create();
  await w.pass(60_000);
  await w.add({ events: EVENTS });

  const firstId = w.issueId;
  noteAsker(firstId, "delete", BOB);
  await w.told({
    operation: {
      id: "del-1",
      index: 99,
      timestampUtcMs: String(w.clock.nowMs()),
      action: {
        id: "del-a1",
        type: "DELETE_DOCUMENT",
        input: { documentId: firstId },
        context: {
          signer: { user: { address: BOT_ADDRESS }, app: { key: BOT_KEY } },
        },
      },
    } as never,
    context: {
      documentId: firstId,
      documentType: "issueyard/issue",
      scope: "document",
      branch: "main",
      ordinal: 100,
    },
  });
  await w.pass();

  w.another();
  await w.create(ALICE, { title: "Second" });
  await w.pass(60_000);
  const secondId = w.issueId;
  await w.told({
    operation: {
      id: "del-2",
      index: 99,
      timestampUtcMs: String(w.clock.nowMs()),
      action: {
        id: "del-a2",
        type: "DELETE_DOCUMENT",
        input: { documentId: secondId },
        context: {
          signer: { user: { address: BOT_ADDRESS }, app: { key: BOT_KEY } },
        },
      },
    } as never,
    context: {
      documentId: secondId,
      documentType: "issueyard/issue",
      scope: "document",
      branch: "main",
      ordinal: 101,
    },
  });
  await w.pass();

  expect(happened()).toEqual([
    `**Bob** deleted **API-13 Fix login redirect**`,
    `**Alice** created ${link("Second", 14)}`,
    `**API-14 Second** was deleted`,
  ]);
});
