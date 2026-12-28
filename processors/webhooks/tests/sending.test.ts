// 14 §7 "Webhooks": where a delivery may go, what it carries, and what never shows.
import { createHmac } from "node:crypto";
import {
  ALICE,
  AT,
  BOB,
  WORKSPACE,
} from "../../../tests/harness/notifier/world.js";
import {
  webhookWorld,
  type WebhookWorld,
} from "../../../tests/harness/webhooks/index.js";
import {
  createWebhook,
  listWebhooks,
  pauseWebhook,
  removeWebhook,
  testWebhook,
  updateWebhook,
} from "../api.js";
import { namedHosts } from "../config.js";
import { isPublicAddress } from "../public-post.js";
import { deliver } from "../send.js";

let w: WebhookWorld;
let lines: string[];
beforeEach(async () => {
  lines = [];
  for (const level of ["log", "info", "warn", "error"] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    });
  w = await webhookWorld();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await w.end();
});

const SECRET = "a-secret-for-signing";

describe("trying again", () => {
  it("tries a failing service again with the same id and body, and gives up within a quarter of an hour", async () => {
    w.service.answer(() => ({ status: 503 }));
    const { id } = await w.add();
    await w.create();
    await w.pass();
    expect(await w.deliveries(id)).toMatchObject([
      {
        result: "WAITING",
        status: 503,
        tries: 1,
        nextAt: expect.any(Date) as unknown,
      },
    ]);
    await w.pass(21_000);
    await w.pass(121_000);
    await w.pass(601_000);
    await w.pass(3_600_000);
    const { received } = w.service;
    expect(received).toHaveLength(4);
    expect(new Set(received.map((one) => one.raw)).size).toBe(1);
    const [delivery] = await w.deliveries(id);
    expect(
      new Set(received.map((one) => one.headers["x-issueyard-delivery"])),
    ).toEqual(new Set([delivery.id]));
    expect(delivery).toMatchObject({
      result: "FAILED",
      tries: 4,
      reason: "The service answered 503.",
      nextAt: null,
    });
  });

  it("goes on after a restart, and only with what was still waiting", async () => {
    w.service.answer((nth) => ({ status: nth === 1 ? 500 : 200 }));
    const { id } = await w.add();
    await w.create();
    await w.pass();
    w.restart();
    await w.pass(21_000);
    w.restart();
    await w.pass(60_000);
    expect(w.service.received).toHaveLength(2);
    expect(await w.deliveries(id)).toMatchObject([
      { result: "SENT", tries: 2 },
    ]);
  });

  it("sends nothing that waited for longer than a quarter of an hour", async () => {
    w.service.answer(() => ({ status: 500 }));
    const { id } = await w.add();
    await w.create();
    await w.pass();
    w.clock.advance(3_600_000);
    w.restart();
    await w.pass();
    expect(w.service.received).toHaveLength(1);
    expect(await w.deliveries(id)).toMatchObject([{ result: "FAILED" }]);
  });

  it.each([400, 401, 404, 410])("takes %i for a no", async (status) => {
    w.service.answer(() => ({ status }));
    const { id } = await w.add();
    await w.create();
    await w.pass();
    await w.pass(60_000);
    expect(w.service.received).toHaveLength(1);
    expect(await w.deliveries(id)).toMatchObject([
      { result: "FAILED", status, tries: 1 },
    ]);
  });

  it("doesn't follow a redirect", async () => {
    w.service.answer(() => ({
      status: 307,
      headers: { location: `http://${w.service.host}/elsewhere` },
    }));
    const { id } = await w.add();
    await w.create();
    await w.pass();
    await w.pass(60_000);
    expect(w.service.received.map((one) => one.path)).toEqual([
      "/hooks/very-secret-path",
    ]);
    expect(await w.deliveries(id)).toMatchObject([
      {
        result: "FAILED",
        reason: "The service points to another address, which isn't followed.",
      },
    ]);
  });

  it("drops what waits when the webhook is paused or removed", async () => {
    w.service.answer(() => ({ status: 500 }));
    const { id } = await w.add();
    await w.create();
    await w.pass();
    await pauseWebhook(WORKSPACE, id, true, ALICE);
    await w.pass(60_000);
    expect(w.service.received).toHaveLength(1);
    expect(await w.deliveries(id)).toMatchObject([
      { result: "FAILED", reason: "The webhook was paused." },
    ]);
    await removeWebhook(WORKSPACE, id);
    expect(
      await w.tables.selectFrom("webhook_deliveries").selectAll().execute(),
    ).toEqual([]);
  });
});

describe("where it may go", () => {
  it.each([
    "http://example.com/hook",
    "https://127.0.0.1/hook",
    "https://10.1.2.3/hook",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/hook",
    "https://[::ffff:10.0.0.1]/hook",
    "https://ann:pass@example.com/hook",
    "https://example.com:22/hook",
    "ftp://example.com/hook",
    "not an address",
    "",
  ])("refuses %s", async (address) => {
    await expect(w.add({ address })).rejects.toMatchObject({
      code: "WEBHOOK_ADDRESS_INVALID",
    });
  });

  it("refuses a name that leads inside, when it is saved and again at each delivery", async () => {
    let leadsTo = "10.0.0.5";
    await w.end();
    w = await webhookWorld({
      find: () => Promise.resolve([{ address: leadsTo, family: 4 }]),
    });
    const address = "https://hooks.example.com/abc";
    await expect(w.add({ address })).rejects.toMatchObject({
      code: "WEBHOOK_ADDRESS_INVALID",
    });
    leadsTo = "93.184.215.14";
    const { id } = await w.add({ address });
    leadsTo = "127.0.0.1";
    await w.create();
    await w.pass();
    expect(await w.deliveries(id)).toMatchObject([
      {
        result: "FAILED",
        tries: 1,
        reason: "The address isn't open to the internet.",
      },
    ]);
  });

  it("says that a name can't be found", async () => {
    await w.end();
    w = await webhookWorld({
      find: () =>
        Promise.reject(Object.assign(new Error("x"), { code: "ENOTFOUND" })),
    });
    await expect(
      w.add({ address: "https://nowhere.example/x" }),
    ).rejects.toMatchObject({ code: "WEBHOOK_ADDRESS_UNKNOWN" });
  });

  it("knows public addresses from others", () => {
    for (const address of ["8.8.8.8", "2606:4700::1111"])
      expect(isPublicAddress(address)).toBe(true);
    for (const address of [
      "100.64.0.1",
      "172.31.0.1",
      "0.0.0.0",
      "fe80::1",
      "fd00::1",
      "2002:7f00:1::",
      "host",
    ])
      expect(isPublicAddress(address)).toBe(false);
  });

  it("reads the named hosts, which need a port", () => {
    expect([...namedHosts("localhost:3773, box.lan , [::1]:80,a/b:1")]).toEqual(
      ["localhost:3773", "[::1]:80"],
    );
  });

  it("gives up on a service that doesn't answer", async () => {
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(
      AbortSignal.abort(new Error("late")),
    );
    expect(
      await deliver(
        { address: w.service.url, secret: null },
        { id: "d", event: "test", body: "{}" },
        { named: namedHosts() },
      ),
    ).toEqual({
      is: "again",
      status: null,
      reason: "No answer within 10 seconds.",
    });
  });
});

describe("JSON", () => {
  it("has a documented body, signed as GitHub signs it", async () => {
    await w.create(ALICE, { dueDate: "2027-01-05" });
    await w.pass(60_000);
    const { id } = await w.add({
      form: "JSON",
      secret: SECRET,
      events: ["STATUS_CHANGED", "ASSIGNED", "COMMENTED", "FIELDS_CHANGED"],
    });
    await w.status("done");
    await w.assign(BOB);
    await w.issue(
      w.actions.issue.setPriority({ priority: "HIGH", at: AT }),
      ALICE,
    );
    await w.comment("c-1", "All **good**", ALICE);
    await w.pass();
    const [{ body, raw, headers }] = w.service.received;
    const [delivery] = await w.deliveries(id);
    expect(headers["x-hub-signature-256"]).toBe(
      `sha256=${createHmac("sha256", SECRET).update(raw).digest("hex")}`,
    );
    expect(headers["x-issueyard-event"]).toBe("issue.status_changed");
    expect(body).toEqual({
      event: "issue.status_changed",
      events: [
        "issue.status_changed",
        "issue.assigned",
        "issue.commented",
        "issue.priority_changed",
      ],
      delivery: delivery.id,
      at: expect.stringMatching(/^2026-12-01T10:01/) as unknown,
      workspace: { id: WORKSPACE, name: "Acme", slug: "acme" },
      project: { id: "project-iy", key: "API", name: "API" },
      issue: {
        id: w.issueId,
        key: "API-13",
        title: "Fix login redirect",
        status: { name: "Done", category: "COMPLETED" },
        priority: "HIGH",
        dueDate: "2027-01-05",
        assignees: [{ name: "Bob", handle: "bob" }],
        labels: [],
        description: "",
        commentCount: 1,
        url: "https://issues.example/acme/issue/API-13",
      },
      actor: { kind: "PERSON", name: "Alice", handle: "alice" },
      changes: {
        status: {
          before: { name: "Todo", category: "UNSTARTED" },
          after: { name: "Done", category: "COMPLETED" },
        },
        assignees: { added: [{ name: "Bob", handle: "bob" }] },
        priority: { before: "NONE", after: "HIGH" },
      },
      comments: [{ id: "c-1", internal: false, excerpt: "All good" }],
    });
  });
});

describe("what never shows", () => {
  it("gives neither address nor secret away: not in an answer, a delivery, the log or the tables", async () => {
    w.service.answer((nth) => ({ status: nth === 1 ? 500 : 404 }));
    const made = await w.add({ form: "JSON", secret: SECRET });
    await w.create();
    await w.pass();
    await w.pass(21_000);
    const tested = await testWebhook(WORKSPACE, made.id, ALICE);
    const changed = await updateWebhook(
      WORKSPACE,
      made.id,
      { name: "Other", secret: "another-secret" },
      ALICE,
    );
    const refused = await updateWebhook(
      WORKSPACE,
      made.id,
      { address: "http://very-secret-path.example" },
      ALICE,
    ).catch((error: unknown) => error as Error);
    const tables = await Promise.all(
      (["webhooks", "webhook_deliveries", "webhook_changes"] as const).map(
        (table) => w.tables.selectFrom(table).selectAll().execute(),
      ),
    );
    const everything = JSON.stringify([
      made,
      tested,
      changed,
      (refused as Error).message,
      await listWebhooks(WORKSPACE, ALICE),
      await w.deliveries(made.id),
      lines,
      tables,
    ]);
    expect(everything).not.toContain("very-secret-path");
    expect(everything).not.toContain(SECRET);
    expect(everything).not.toContain("another-secret");
    expect(everything).not.toContain("the service says");
    expect(lines.join("\n")).toContain('"event":"not_delivered"');
    expect(lines.join("\n")).not.toContain("Fix login redirect");
    expect(changed).toMatchObject({ host: w.service.host, hasSecret: true });
  });

  it("stores nothing without a key, and says so", async () => {
    const { id } = await w.add();
    delete process.env.ISSUEYARD_TOKEN_KEY;
    await expect(w.add()).rejects.toMatchObject({
      code: "WEBHOOK_NO_KEY",
      message: expect.stringContaining("ISSUEYARD_TOKEN_KEY") as unknown,
    });
    expect(await listWebhooks(WORKSPACE, ALICE)).toMatchObject([
      { id, stopped: "ADDRESS_UNREADABLE" },
    ]);
  });
});

describe("settings", () => {
  it("keeps at most twenty-five webhooks", async () => {
    for (let i = 0; i < 25; i += 1) await w.add({ name: `No ${i}` });
    await expect(w.add()).rejects.toMatchObject({ code: "LIMIT_EXCEEDED" });
  });

  it.each([
    [{ name: "  " }, "NAME_INVALID"],
    [{ events: [] }, "INVALID_INPUT"],
    [{ allProjects: false, projectIds: [] }, "INVALID_INPUT"],
    [{ allProjects: false, projectIds: ["other"] }, "PROJECT_NOT_FOUND"],
    [{ form: "JSON", secret: "short" }, "WEBHOOK_SECRET_INVALID"],
  ] as const)("refuses %j", async (input, code) => {
    await expect(w.add(input as never)).rejects.toMatchObject({ code });
  });

  it("keeps what isn't named, and a secret only for JSON", async () => {
    const { id } = await w.add({ form: "JSON", secret: SECRET });
    expect(
      await updateWebhook(WORKSPACE, id, { onlyDone: true }, ALICE),
    ).toMatchObject({ name: "News", hasSecret: true, onlyDone: true });
    expect(
      await updateWebhook(WORKSPACE, id, { form: "CHAT" }, ALICE),
    ).toMatchObject({ form: "CHAT", hasSecret: false });
  });

  it("sends a test at once, also while paused, and not too many", async () => {
    const { id } = await w.add();
    await pauseWebhook(WORKSPACE, id, true, ALICE);
    expect(await testWebhook(WORKSPACE, id, ALICE)).toMatchObject({
      event: "test",
      result: "SENT",
      status: 200,
    });
    expect(w.service.texts()).toEqual([
      "This is a test from Issueyard, sent by **Alice**. News about **Acme** will show up here.",
    ]);
    for (let i = 0; i < 4; i += 1) await testWebhook(WORKSPACE, id, ALICE);
    await expect(testWebhook(WORKSPACE, id, ALICE)).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
  });

  it("answers for no other workspace", async () => {
    const { id } = await w.add();
    await expect(
      createWebhook("ws-2", { name: "x", address: w.service.url }, ALICE),
    ).rejects.toMatchObject({ code: "WEBHOOK_NOT_FOUND" });
    await expect(removeWebhook("ws-2", id)).rejects.toMatchObject({
      code: "WEBHOOK_NOT_FOUND",
    });
  });
});
