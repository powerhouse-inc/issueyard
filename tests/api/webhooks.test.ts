/** @module-tag slow */
// 11 "Webhooks" through the real path: an admin makes a webhook over GraphQL,
// their client adds an issue, moves it and comments, the allocator numbers
// it, and a small service on this computer gets one message for each.
import { createHmac } from "node:crypto";
import { generateId, type Action } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  IssueV1,
  IssueV2,
  ProjectV1,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import { Issue } from "../../document-models/issue/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type GraphQLResult,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import {
  startClientPeer,
  type ClientPeer,
} from "../harness/two-reactors/index.js";
import { receiver, type Receiver } from "../harness/webhooks/index.js";

const FIELDS = `id name host form events allProjects projectIds hiddenProjects hasSecret paused stopped madeBy lastResult`;
const LIST = `query ($workspaceId: PHID!) { webhooks(workspaceId: $workspaceId) { canKeepAddresses webhooks { ${FIELDS} } } }`;
const CREATE = `mutation ($workspaceId: PHID!, $input: WebhookInput!) { createWebhook(workspaceId: $workspaceId, input: $input) { ${FIELDS} } }`;
const DELIVERIES = `query ($workspaceId: PHID!, $webhookId: ID!) { webhookDeliveries(workspaceId: $workspaceId, webhookId: $webhookId) { id event issueKey result status reason tries } }`;
const TEST = `mutation ($workspaceId: PHID!, $webhookId: ID!) { testWebhook(workspaceId: $workspaceId, webhookId: $webhookId) { event result status } }`;
const REMOVE = `mutation ($workspaceId: PHID!, $webhookId: ID!) { removeWebhook(workspaceId: $workspaceId, webhookId: $webhookId) }`;
const PAUSE = `mutation ($workspaceId: PHID!, $webhookId: ID!) { setWebhookPaused(workspaceId: $workspaceId, webhookId: $webhookId, paused: true) { paused } }`;
const UPDATE = `mutation ($workspaceId: PHID!, $webhookId: ID!, $input: WebhookInput!) { updateWebhook(workspaceId: $workspaceId, webhookId: $webhookId, input: $input) { ${FIELDS} } }`;
const OPEN = `mutation ($driveId: PHID!) { openDrive(driveId: $driveId, displayName: "Alice", appUrl: "https://connect.example/d/news") { slug } }`;
const SECRET = "a-secret-for-signing";

let service: Receiver;
let tracker: Tracker;
let peer: ClientPeer;
let alice: TestIdentity;
let bob: TestIdentity;
let stranger: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;
let statuses: { id: string; name: string; category: string }[];

const ok = <T>(result: GraphQLResult<T>): T => {
  expect(result.errors).toEqual([]);
  return result.data!;
};
type Hook = { id: string } & Record<string, unknown>;
type Answer = {
  webhooks: { canKeepAddresses: boolean; webhooks: Hook[] };
  createWebhook: Hook;
  webhookDeliveries: Record<string, unknown>[];
  testWebhook: Record<string, unknown>;
  removeWebhook: boolean;
};
const call = (
  query: string,
  variables: Record<string, unknown> = {},
  caller = alice,
) =>
  tracker.call<Answer>(
    query,
    { workspaceId: workspace.workspaceId, ...variables },
    caller,
  );
const codes = async (result: Promise<GraphQLResult<unknown>>) =>
  (await result).errors.map(
    (error) => (error as { extensions?: { code?: string } }).extensions?.code,
  );
const arrived = async (count: number) => {
  await until(
    () => Promise.resolve(service.received.length),
    (length) => length >= count,
    40_000,
  );
  expect(service.received).toHaveLength(count);
  return service.received;
};
const now = () => new Date().toISOString();

/** What Alice does in her app: signed by her, and brought here by sync. */
async function does(issueId: string, actions: Action[]) {
  const job = await peer.client.write.execute(issueId, "main", actions);
  await job.readable;
}

beforeAll(async () => {
  process.env.ISSUEYARD_TOKEN_KEY = Buffer.alloc(32, 3).toString("base64");
  service = await receiver();
  process.env.ISSUEYARD_WEBHOOK_HOSTS = service.host;
  tracker = await startTracker();
  [alice, bob, stranger] = await Promise.all(
    ["alice", "bob", "carol"].map((name) => tracker.identity(name)),
  );
  workspace = await tracker.createWorkspace(alice, "news");
  await tracker.addMember(workspace, bob, "members");
  projectId = await tracker.createProject(alice, workspace, "API");
  const project = await tracker.switchboard.client.read.get(projectId);
  ({ statuses } = (
    project.state as unknown as { global: { statuses: typeof statuses } }
  ).global);
  ok(
    await tracker.call(OPEN, { driveId: workspace.driveId }, alice, {
      origin: "https://connect.example",
    }),
  );
  const [group, drive] = await Promise.all(
    ["powerhouse/reactor-group", "powerhouse/reactor-drive"].map((type) =>
      tracker.switchboard.client.read.getDocumentModelModule(type),
    ),
  );
  peer = await startClientPeer({
    name: "alice",
    identity: alice,
    renown: tracker.renown,
    switchboard: tracker.switchboard,
    documentModels: [
      group,
      drive,
      AccountV1,
      ProjectV1,
      IssueV1,
      IssueV2,
      ViewV1,
      WorkspaceV1,
    ],
  });
  const remote = await peer.attachDrive(workspace.driveId);
  await until(
    async () => {
      peer.syncManager.triggerPull(remote);
      return peer.client.read.get(projectId).catch(() => null);
    },
    Boolean,
    60_000,
  );
}, 240_000);

afterAll(async () => {
  await peer?.stop();
  await tracker?.stop();
  await service?.close();
  delete process.env.ISSUEYARD_TOKEN_KEY;
  delete process.env.ISSUEYARD_WEBHOOK_HOSTS;
});

describe("webhooks on a Switchboard", () => {
  it("are for owners and admins of the workspace only", async () => {
    const input = { name: "News", address: service.url };
    for (const [query, variables] of [
      [LIST, {}],
      [CREATE, { input }],
      [DELIVERIES, { webhookId: "x" }],
      [TEST, { webhookId: "x" }],
      [REMOVE, { webhookId: "x" }],
      [PAUSE, { webhookId: "x" }],
      [UPDATE, { webhookId: "x", input }],
    ] as const) {
      expect(await codes(call(query, variables, bob))).toEqual(["FORBIDDEN"]);
      expect(await codes(call(query, variables, stranger))).toEqual([
        "NOT_FOUND",
      ]);
      expect(
        (
          await tracker.call(query, {
            ...variables,
            workspaceId: workspace.workspaceId,
          })
        ).data,
      ).toBeNull();
    }
    expect(ok(await call(LIST)).webhooks).toEqual({
      canKeepAddresses: true,
      webhooks: [],
    });
  });

  it("post what a member's app does, once each, with the issue's number and a link", async () => {
    const chat = ok(
      await call(CREATE, { input: { name: "Chat", address: service.url } }),
    ).createWebhook;
    expect(chat).toMatchObject({
      host: service.host,
      form: "CHAT",
      allProjects: true,
      madeBy: expect.stringMatching(new RegExp(alice.address, "i")) as unknown,
      stopped: null,
    });

    const issue = await peer.client.read.newDocument("issueyard/issue");
    const added = await peer.client.write.drives.addFile(
      workspace.driveId,
      issue,
    );
    await added.readable;
    const issueId = added.documentId;
    await does(issueId, [
      Issue.actions.initIssue({
        projectId,
        title: "Say [hello](x) to @everyone",
        description: "",
        revisionId: generateId(),
        statusId: statuses.find((one) => one.category === "UNSTARTED")!.id,
        sortKey: "a0",
        priority: "HIGH",
        source: "NATIVE",
        at: now(),
      } as never),
    ]);
    const nothing = "\u200b";
    const link = `[API-1 Say \\[hello\\](x) to @${nothing}everyone](https://connect.example/d/news#/news/issue/API-1)`;
    const [first] = await arrived(1);
    expect(first.body).toEqual({
      text: `**Alice** created ${link}\nAPI · Todo · High priority`,
    });

    const done = statuses.find((one) => one.category === "COMPLETED")!;
    await does(issueId, [
      Issue.actions.setStatus({
        statusId: done.id,
        sortKey: "a0",
        at: now(),
      }),
    ]);
    expect((await arrived(2))[1].body.text).toBe(
      `**Alice** moved ${link} from Todo to **${done.name}**\nAPI · High priority`,
    );

    const json = ok(
      await call(CREATE, {
        input: {
          name: "Robot",
          address: service.url,
          form: "JSON",
          secret: SECRET,
          events: ["COMMENTED"],
        },
      }),
    ).createWebhook;
    await does(issueId, [
      Issue.actions.addComment({
        id: generateId(),
        body: "It says **hello** now.",
        internal: false,
        at: now(),
      }),
    ]);
    const received = (await arrived(4)).slice(2);
    expect(received.find((one) => one.body.text)?.body.text).toBe(
      `**Alice** commented on ${link}\nAPI · ${done.name} · High priority\n> It says hello now.`,
    );
    const signed = received.find((one) => one.body.event)!;
    expect(signed.headers["x-hub-signature-256"]).toBe(
      `sha256=${createHmac("sha256", SECRET).update(signed.raw).digest("hex")}`,
    );
    expect(signed.body).toMatchObject({
      event: "issue.commented",
      issue: { key: "API-1", status: { category: "COMPLETED" } },
      actor: { kind: "PERSON", name: "Alice" },
      comments: [{ excerpt: "It says hello now." }],
    });

    const deliveries = ok(await call(DELIVERIES, { webhookId: json.id }));
    expect(deliveries.webhookDeliveries).toEqual([
      {
        id: signed.headers["x-issueyard-delivery"],
        event: "issue.commented",
        issueKey: "API-1",
        result: "SENT",
        status: 200,
        reason: null,
        tries: 1,
      },
    ]);
    const all = JSON.stringify([
      await call(LIST),
      await call(DELIVERIES, { webhookId: chat.id }),
      deliveries,
    ]);
    expect(all).not.toContain("very-secret-path");
    expect(all).not.toContain(SECRET);
  }, 180_000);

  it("send a test, and are gone once they are removed", async () => {
    const before = service.received.length;
    const [{ id }] = ok(await call(LIST)).webhooks.webhooks;
    expect(ok(await call(TEST, { webhookId: id })).testWebhook).toEqual({
      event: "test",
      result: "SENT",
      status: 200,
    });
    await arrived(before + 1);
    expect(ok(await call(REMOVE, { webhookId: id })).removeWebhook).toBe(true);
    expect(await codes(call(TEST, { webhookId: id }))).toEqual([
      "WEBHOOK_NOT_FOUND",
    ]);
    expect(
      await codes(
        call(CREATE, {
          input: { name: "x", address: "https://192.168.0.1/hook" },
        }),
      ),
    ).toEqual(["WEBHOOK_ADDRESS_INVALID"]);
  });
});
