/** The tables of the webhooks that others post to. */
import { createHash, randomUUID } from "node:crypto";
import type { Selectable } from "kysely";
import { CHAIN_MS, MAX_DELIVERIES } from "./config.js";
import type {
  Arrival,
  WebhookArrivalsTable,
  WebhookIncomingTable,
  WebhookRefsTable,
} from "./schema.js";
import { DAY_MS, KEEP_DELIVERIES_MS, type Db } from "./store.js";

export type IncomingRow = Selectable<WebhookIncomingTable>;
export type ArrivalRow = Selectable<WebhookArrivalsTable>;
export type RefRow = Selectable<WebhookRefsTable>;

export const hashOf = (text: string) =>
  createHash("sha256").update(text).digest("hex");

// ---- Webhooks ----

export const incomingOf = (db: Db, workspaceId: string) =>
  db
    .selectFrom("webhook_incoming")
    .selectAll()
    .where("workspace_id", "=", workspaceId)
    .orderBy("created_at")
    .orderBy("id")
    .execute();

export const incomingByToken = (db: Db, token: string) =>
  db
    .selectFrom("webhook_incoming")
    .selectAll()
    .where("token_hash", "=", hashOf(token))
    .executeTakeFirst();

export async function removeIncoming(db: Db, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  for (const table of ["webhook_arrivals", "webhook_refs"] as const)
    await db.deleteFrom(table).where("webhook_id", "in", ids).execute();
  await db.deleteFrom("webhook_incoming").where("id", "in", ids).execute();
}

// ---- What a sender calls a thing ----

/** The row for a sender's id: a new one, or the one that is there. */
export async function claimRef(
  db: Db,
  webhookId: string,
  ref: string,
  now: Date,
): Promise<RefRow> {
  await db
    .insertInto("webhook_refs")
    .values({
      webhook_id: webhookId,
      ref,
      change_id: randomUUID(),
      made_at: now.toISOString(),
      issue_id: null,
      said: null,
      said_change_id: null,
      said_at: null,
    })
    .onConflict((oc) => oc.columns(["webhook_id", "ref"]).doNothing())
    .execute();
  return db
    .selectFrom("webhook_refs")
    .selectAll()
    .where("webhook_id", "=", webhookId)
    .where("ref", "=", ref)
    .executeTakeFirstOrThrow();
}

export const findRef = (db: Db, webhookId: string, ref: string) =>
  db
    .selectFrom("webhook_refs")
    .selectAll()
    .where("webhook_id", "=", webhookId)
    .where("ref", "=", ref)
    .executeTakeFirst();

/** Lets go of an issue that was deleted, so that the id can mean a new one. */
export async function dropRef(db: Db, row: RefRow): Promise<void> {
  await db
    .deleteFrom("webhook_refs")
    .where("webhook_id", "=", row.webhook_id)
    .where("ref", "=", row.ref)
    .where("change_id", "=", row.change_id)
    .execute();
}

export async function setRef(
  db: Db,
  row: Pick<RefRow, "webhook_id" | "ref">,
  change: Partial<
    Pick<RefRow, "issue_id" | "said" | "said_change_id" | "said_at">
  >,
): Promise<void> {
  await db
    .updateTable("webhook_refs")
    .set(change)
    .where("webhook_id", "=", row.webhook_id)
    .where("ref", "=", row.ref)
    .execute();
}

// ---- What a webhook did ----

/** Written down before it is done, for the outgoing webhooks to look up. */
export async function noteDoing(
  db: Db,
  actionIds: readonly string[],
  what: {
    workspaceId: string;
    issueId: string;
    depth: number;
    isTold: boolean;
    at: Date;
  },
): Promise<void> {
  await db
    .insertInto("webhook_doings")
    .values(
      actionIds.map((id) => ({
        action_id: id,
        workspace_id: what.workspaceId,
        issue_id: what.issueId,
        depth: what.depth,
        is_told: what.isTold,
        at: what.at,
      })),
    )
    .onConflict((oc) => oc.column("action_id").doNothing())
    .execute();
}

/** Whether other services may hear of what this action did. */
export async function mayTellOf(db: Db, actionId: string): Promise<boolean> {
  const row = await db
    .selectFrom("webhook_doings")
    .select("is_told")
    .where("action_id", "=", actionId)
    .executeTakeFirst();
  return row?.is_told ?? true;
}

/** The issues that webhooks wrote to within the last hour, the newest first. */
export const lastDoings = (db: Db, workspaceId: string, now: number) =>
  db
    .selectFrom("webhook_doings")
    .leftJoin(
      "webhook_issues",
      "webhook_issues.issue_id",
      "webhook_doings.issue_id",
    )
    .select((eb) => [
      "webhook_doings.issue_id",
      "webhook_issues.project_id",
      "webhook_issues.number",
      eb.fn.max("webhook_doings.depth").as("depth"),
    ])
    .where("webhook_doings.workspace_id", "=", workspaceId)
    .where("webhook_doings.at", ">", new Date(now - CHAIN_MS))
    .groupBy([
      "webhook_doings.issue_id",
      "webhook_issues.project_id",
      "webhook_issues.number",
    ])
    .orderBy((eb) => eb.fn.max("webhook_doings.at"), "desc")
    .limit(500)
    .execute();

// ---- Deliveries ----

let position = 0;

/** Writes down what became of a delivery, and lets go of the oldest that are over. */
export async function addArrival(
  db: Db,
  webhook: Pick<IncomingRow, "id" | "project_id">,
  what: { result: Arrival; reason: string | null; issueId: string | null },
  now: Date,
): Promise<void> {
  await db
    .updateTable("webhook_incoming")
    .set({ last_at: now, last_result: what.result })
    .where("id", "=", webhook.id)
    .execute();
  if (what.result === "REFUSED") {
    const alike = await db
      .updateTable("webhook_arrivals")
      .set((eb) => ({ count: eb("count", "+", 1) }))
      .where("webhook_id", "=", webhook.id)
      .where("result", "=", "REFUSED")
      .where("reason", "=", what.reason)
      .where("at", ">", new Date(now.getTime() - 60_000))
      .returning("id")
      .execute();
    if (alike.length > 0) return;
  }
  await db
    .insertInto("webhook_arrivals")
    .values({
      id: randomUUID(),
      webhook_id: webhook.id,
      project_id: webhook.project_id,
      at: now,
      position: position++,
      result: what.result,
      reason: what.reason,
      issue_id: what.issueId,
      count: 1,
    })
    .execute();
  const newest = await arrivalIds(db, webhook.id);
  if (newest.length < MAX_DELIVERIES) return;
  await db
    .deleteFrom("webhook_arrivals")
    .where("webhook_id", "=", webhook.id)
    .where("id", "not in", newest)
    .execute();
}

const arrivalIds = async (db: Db, webhookId: string) =>
  (
    await db
      .selectFrom("webhook_arrivals")
      .select("id")
      .where("webhook_id", "=", webhookId)
      .orderBy("at", "desc")
      .orderBy("position", "desc")
      .limit(MAX_DELIVERIES)
      .execute()
  ).map((row) => row.id);

/** The last deliveries with their issues' numbers, the newest first. */
export const arrivalsOf = (db: Db, webhookId: string, now: number) =>
  db
    .selectFrom("webhook_arrivals")
    .leftJoin(
      "webhook_issues",
      "webhook_issues.issue_id",
      "webhook_arrivals.issue_id",
    )
    .selectAll("webhook_arrivals")
    .select([
      "webhook_issues.number as number",
      "webhook_issues.project_id as now_in",
    ])
    .where("webhook_arrivals.webhook_id", "=", webhookId)
    .where("webhook_arrivals.at", ">=", new Date(now - KEEP_DELIVERIES_MS))
    .orderBy("webhook_arrivals.at", "desc")
    .orderBy("webhook_arrivals.position", "desc")
    .limit(MAX_DELIVERIES)
    .execute();

export async function forgetOldArrivals(db: Db, now: number): Promise<void> {
  await db
    .deleteFrom("webhook_arrivals")
    .where("at", "<", new Date(now - KEEP_DELIVERIES_MS))
    .execute();
  await db
    .deleteFrom("webhook_doings")
    .where("at", "<", new Date(now - DAY_MS))
    .execute();
}
