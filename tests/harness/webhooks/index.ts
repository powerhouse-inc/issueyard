/**
 * The notifier's world with the webhooks beside it, and a small service on
 * this computer that writes down what it is sent. Nothing leaves the machine.
 */
import { createHash } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { OperationWithContext } from "document-model";
import {
  startWebhooks,
  stopWebhooks,
  type WebhookInput,
} from "../../../processors/webhooks/api.js";
import * as api from "../../../processors/webhooks/api.js";
import { namedHosts } from "../../../processors/webhooks/config.js";
import { Courier } from "../../../processors/webhooks/courier.js";
import { WebhookEngine } from "../../../processors/webhooks/engine.js";
import { up } from "../../../processors/webhooks/migrations.js";
import type { Find } from "../../../processors/webhooks/public-post.js";
import type { DB } from "../../../processors/webhooks/schema.js";
import type { Db } from "../../../processors/webhooks/store.js";
import {
  ALICE,
  AT,
  BOT_ADDRESS,
  BOT_KEY,
  PROJECT,
  WORKSPACE,
  world,
} from "../notifier/world.js";

export type Received = {
  path: string;
  headers: IncomingHttpHeaders;
  raw: string;
  body: { text?: string; event?: string } & Record<string, unknown>;
};

export type Receiver = Awaited<ReturnType<typeof receiver>>;

/** Answers 200 until told otherwise. */
export async function receiver() {
  const received: Received[] = [];
  let answer: (nth: number) => {
    status: number;
    headers?: Record<string, string>;
  } = () => ({ status: 200 });
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      received.push({
        path: request.url ?? "",
        headers: request.headers,
        raw,
        body: JSON.parse(raw) as Received["body"],
      });
      const { status, headers } = answer(received.length);
      response.writeHead(status, headers).end("what the service says");
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  return {
    received,
    texts: () => received.map((one) => one.body.text as string),
    host: `127.0.0.1:${port}`,
    url: `http://127.0.0.1:${port}/hooks/very-secret-path`,
    answer(next: typeof answer) {
      answer = next;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

const STATUSES = [
  { id: "todo", name: "Todo", category: "UNSTARTED" },
  { id: "doing", name: "In Progress", category: "STARTED" },
  { id: "done", name: "Done", category: "COMPLETED" },
];

export type WebhookWorld = Awaited<ReturnType<typeof webhookWorld>>;

export async function webhookWorld(
  options: { hostKey?: string; find?: Find } = {},
) {
  process.env.ISSUEYARD_TOKEN_KEY = createHash("sha256")
    .update("a key for tests")
    .digest("base64");
  process.env.ISSUEYARD_CONNECT_URL = "https://issues.example";
  const base = await world({ hostKey: options.hostKey });
  Object.assign(base.project, { key: "API", name: "API", statuses: STATUSES });
  const service = await receiver();
  process.env.ISSUEYARD_WEBHOOK_HOSTS = service.host;

  const store = createTestRelationalDb();
  const namespace = await store.createNamespace<DB>("Webhooks");
  await up(namespace);
  const db = namespace as unknown as Db;
  const { access } = base.engine;
  const makeEngine = () =>
    new WebhookEngine(db, access, base.clock, () => options.hostKey ?? BOT_KEY);
  const engine = makeEngine();
  const host = {
    db,
    access,
    clock: base.clock,
    read: base.read,
    owned: (id: string) => engine.owned(id),
    named: () => namedHosts(),
    find: options.find,
  };
  const start = () => {
    const courier = new Courier(host);
    engine.onGathered = (due) => courier.wakeAt(due);
    startWebhooks({ ...host, courier });
    return courier;
  };
  let courier = start();

  const settle = async () => {
    await courier.look();
    await courier.settled();
  };
  const told = async (entry: OperationWithContext) => {
    await engine.onOperations([entry]);
    return entry;
  };
  let number = 12;

  return {
    ...base,
    get issueId() {
      return base.issueId;
    },
    tables: db,
    engine,
    makeEngine,
    service,
    told,
    issue: async (...args: Parameters<typeof base.issue>) =>
      told(await base.issue(...args)),
    comment: async (...args: Parameters<typeof base.comment>) =>
      told(await base.comment(...args)),
    /** A new issue, which gets its number a moment later. */
    async create(...args: Parameters<typeof base.create>) {
      const entry = await told(await base.create(...args));
      await this.numbered();
      return entry;
    },
    async numbered(projectId = PROJECT) {
      number += 1;
      return told(
        await base.issue(
          base.actions.issue.assignNumber({ number, projectId, at: AT }),
          BOT_ADDRESS,
          BOT_KEY,
        ),
      );
    },
    status: async (statusId: string, by = ALICE, appKey?: string) =>
      told(
        await base.issue(
          base.actions.issue.setStatus({
            statusId,
            sortKey: "a0",
            at: AT,
          }),
          by,
          appKey,
        ),
      ),
    assign: async (address: string, by = ALICE) =>
      told(
        await base.issue(
          base.actions.issue.addAssignee({ address, at: AT }),
          by,
        ),
      ),
    add: (input: WebhookInput = {}, by = ALICE) =>
      api.createWebhook(
        WORKSPACE,
        { name: "News", address: service.url, allProjects: true, ...input },
        by,
      ),
    /** Moves time and lets everything that is due then arrive. */
    async pass(ms = 6_000) {
      base.clock.advance(ms);
      await settle();
      await settle();
    },
    /** What a restart of the server leaves: the tables, and nothing else. */
    restart() {
      courier.stop();
      courier = start();
    },
    deliveries: (id: string) => api.listDeliveries(WORKSPACE, id, ALICE),
    async end() {
      stopWebhooks();
      await courier.settled();
      await service.close();
      await store.destroy();
      await base.close();
      for (const name of [
        "ISSUEYARD_TOKEN_KEY",
        "ISSUEYARD_CONNECT_URL",
        "ISSUEYARD_WEBHOOK_HOSTS",
      ])
        delete process.env[name];
    },
  };
}
