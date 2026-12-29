// 11 "Coming in", "No loop": what a webhook wrote is told to the others only
// while it doesn't look like news that go round.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  ALICE,
  PROJECT,
  WORKSPACE,
} from "../../../tests/harness/notifier/world.js";
import {
  webhookWorld,
  type WebhookWorld,
} from "../../../tests/harness/webhooks/index.js";
import { IN_A_ROW, LONGEST_CHAIN } from "../config.js";
import { mayTellOf, type IncomingRow } from "../incoming-store.js";
import { createIncoming, noteWriting, updateIncoming } from "../incoming.js";

let w: WebhookWorld;
let row: IncomingRow;
beforeEach(async () => {
  w = await webhookWorld();
  row = {
    id: "in-1",
    workspace_id: "w1",
    name: "Monitor",
    token_hash: "hash",
    secret_sealed: null,
    project_id: "p1",
    status_id: null,
    label_ids: "[]",
    assignee: null,
    priority: "NONE",
    paused: false,
    made_by: "0xabc",
    created_at: w.clock.now(),
    last_at: null,
    last_result: null,
    in_a_row: 0,
    wrote_at: null,
  };
  await w.tables.insertInto("webhook_incoming").values(row).execute();
});
afterEach(() => w.end());

/** Writes to a new issue after some seconds, with what came in. */
async function write(seconds: number, body = "") {
  w.clock.advance(seconds * 1000);
  const issue = randomUUID();
  const action = randomUUID();
  const { isTold } = await noteWriting(row, body, issue, [action], []);
  expect(await mayTellOf(w.tables, action)).toBe(isTold);
  return { issue, isTold };
}

it("falls silent after twenty in a row at the pace of news, until a quiet minute", async () => {
  const told: boolean[] = [];
  for (let n = 0; n <= IN_A_ROW; n++) told.push((await write(10)).isTold);
  expect(told).toEqual([
    ...Array.from({ length: IN_A_ROW }, () => true),
    false,
  ]);
  expect((await write(10)).isTold).toBe(false);
  expect((await write(61)).isTold).toBe(true);
});

it("doesn't take a burst for that, which is faster than news go out", async () => {
  for (let n = 0; n < IN_A_ROW * 2; n++)
    expect((await write(1)).isTold).toBe(true);
});

it("counts how far something is from what set it off", async () => {
  let { issue } = await write(0);
  const told: boolean[] = [];
  for (let n = 0; n < LONGEST_CHAIN; n++) {
    const next = await write(1, `Something about ${issue}`);
    told.push(next.isTold);
    issue = next.issue;
  }
  expect(told).toEqual([true, true, false]);
  // After an hour nothing remembers it.
  expect((await write(3700, `Something about ${issue}`)).isTold).toBe(true);
});

it("refuses archived projects when creating or updating an incoming webhook", async () => {
  const created = await createIncoming(
    WORKSPACE,
    { name: "Alerts", projectId: PROJECT },
    ALICE,
  );
  Object.assign(w.project, { archivedAt: "2026-12-01T00:00:00.000Z" });
  await expect(
    createIncoming(WORKSPACE, { name: "Archived", projectId: PROJECT }, ALICE),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await expect(
    updateIncoming(
      WORKSPACE,
      created.webhook.id,
      { projectId: PROJECT },
      ALICE,
    ),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  // Taking over without changing the project still works.
  await expect(
    updateIncoming(WORKSPACE, created.webhook.id, {}, ALICE),
  ).resolves.toMatchObject({ stopped: "PROJECT_GONE" });
});
