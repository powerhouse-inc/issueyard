/** The webhooks' own tables, which only this module reads and writes. */
import type { Kysely, Selectable } from "kysely";
import { together, type Changes, type Doer } from "./changes.js";
import { A_MINUTE, LONGEST_MS, MAX_DELIVERIES, QUIET_MS } from "./config.js";
import { forgetOldArrivals, removeIncoming } from "./incoming-store.js";
import type {
  DB,
  DeliveryResult,
  WebhookChangesTable,
  WebhookDeliveriesTable,
  WebhookEvent,
  WebhooksTable,
} from "./schema.js";

export type Db = Kysely<DB>;
export type WebhookRow = Selectable<WebhooksTable>;
export type DeliveryRow = Selectable<WebhookDeliveriesTable>;
export type ChangesRow = Selectable<WebhookChangesTable>;

export const DAY_MS = 24 * 60 * 60_000;
export const KEEP_DELIVERIES_MS = 30 * DAY_MS;

export const eventsIn = (row: Pick<WebhookRow, "events">) =>
  JSON.parse(row.events) as WebhookEvent[];
export const idsIn = (row: { project_ids: string }) =>
  JSON.parse(row.project_ids) as string[];

// ---- Webhooks ----

/** A workspace's webhooks, the oldest first. */
export const webhooksOf = (db: Db, workspaceId: string) =>
  db
    .selectFrom("webhooks")
    .selectAll()
    .where("workspace_id", "=", workspaceId)
    .orderBy("created_at")
    .orderBy("id")
    .execute();

export const webhookById = (db: Db, id: string) =>
  db.selectFrom("webhooks").selectAll().where("id", "=", id).executeTakeFirst();

export async function removeWebhooks(db: Db, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db
    .deleteFrom("webhook_deliveries")
    .where("webhook_id", "in", ids)
    .execute();
  await db.deleteFrom("webhooks").where("id", "in", ids).execute();
}

/** Forgets a workspace that is gone from this server, and all its webhooks. */
export async function forgetWorkspaceIn(
  db: Db,
  workspaceId: string,
): Promise<void> {
  const rows = await webhooksOf(db, workspaceId);
  await removeWebhooks(
    db,
    rows.map((row) => row.id),
  );
  const incoming = await db
    .selectFrom("webhook_incoming")
    .select("id")
    .where("workspace_id", "=", workspaceId)
    .execute();
  await removeIncoming(
    db,
    incoming.map((row) => row.id),
  );
  for (const table of [
    "webhook_changes",
    "webhook_doings",
    "webhook_issues",
  ] as const)
    await db
      .deleteFrom(table)
      .where("workspace_id", "=", workspaceId)
      .execute();
}

// ---- What is gathered ----

/** Adds changes to the ones the same person just made, or begins with them. */
export async function gather(
  trx: Db,
  row: {
    id: string;
    issueId: string;
    workspaceId: string;
    doer: Doer;
    changes: Changes;
    projectIds: string[];
  },
  now: number,
): Promise<number> {
  const held = await trx
    .selectFrom("webhook_changes")
    .selectAll()
    .where("id", "=", row.id)
    .forUpdate()
    .executeTakeFirst();
  const first = held ? new Date(held.first_at).getTime() : now;
  const due = Math.min(now + QUIET_MS, first + LONGEST_MS);
  const changes = held
    ? together(JSON.parse(held.changes) as Changes, row.changes)
    : row.changes;
  const projects = [
    ...new Set([...(held ? idsIn(held) : []), ...row.projectIds]),
  ];
  const next = {
    changes: JSON.stringify(changes),
    project_ids: JSON.stringify(projects),
    due_at: new Date(due),
  };
  if (held)
    await trx
      .updateTable("webhook_changes")
      .set({ ...next, version: held.version + 1 })
      .where("id", "=", row.id)
      .execute();
  else
    await trx
      .insertInto("webhook_changes")
      .values({
        id: row.id,
        issue_id: row.issueId,
        workspace_id: row.workspaceId,
        doer: JSON.stringify(row.doer),
        first_at: new Date(first),
        version: 1,
        ...next,
      })
      .execute();
  return due;
}

// ---- Deliveries ----

/** How many messages of a webhook were made in the last minute. */
export async function madeInAMinute(
  db: Db,
  webhookId: string,
  now: number,
  event?: string,
): Promise<number> {
  let query = db
    .selectFrom("webhook_deliveries")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("webhook_id", "=", webhookId)
    .where("at", ">", new Date(now - 60_000));
  if (event) query = query.where("event", "=", event);
  return Number((await query.executeTakeFirstOrThrow()).count);
}

export const isOverLimit = async (db: Db, webhookId: string, now: number) =>
  (await madeInAMinute(db, webhookId, now)) >= A_MINUTE;

/** Writes a delivery down, and lets go of the oldest that are over. */
export async function addDelivery(db: Db, row: DeliveryRow): Promise<void> {
  await db.insertInto("webhook_deliveries").values(row).execute();
  await noteLast(db, row.webhook_id, row.at, row.result);
  const newest = await db
    .selectFrom("webhook_deliveries")
    .select("id")
    .where("webhook_id", "=", row.webhook_id)
    .orderBy("at", "desc")
    .orderBy("position", "desc")
    .limit(MAX_DELIVERIES)
    .execute();
  if (newest.length < MAX_DELIVERIES) return;
  await db
    .deleteFrom("webhook_deliveries")
    .where("webhook_id", "=", row.webhook_id)
    .where("result", "!=", "WAITING")
    .where(
      "id",
      "not in",
      newest.map((one) => one.id),
    )
    .execute();
}

const noteLast = (db: Db, id: string, at: Date, result: DeliveryResult) =>
  db
    .updateTable("webhooks")
    .set({ last_at: at, last_result: result })
    .where("id", "=", id)
    .where((eb) => eb.or([eb("last_at", "is", null), eb("last_at", "<=", at)]))
    .execute();

export const deliveriesOf = (db: Db, webhookId: string, now: number) =>
  db
    .selectFrom("webhook_deliveries")
    .selectAll()
    .where("webhook_id", "=", webhookId)
    .where("at", ">=", new Date(now - KEEP_DELIVERIES_MS))
    .orderBy("at", "desc")
    .orderBy("position", "desc")
    .limit(MAX_DELIVERIES)
    .execute();

/** Those that are due, in the order they were made. */
export const dueDeliveries = (db: Db, now: number) =>
  db
    .selectFrom("webhook_deliveries")
    .selectAll()
    .where("result", "=", "WAITING")
    .where("next_at", "<=", new Date(now))
    .orderBy("at")
    .orderBy("position")
    .limit(200)
    .execute();

/**
 * Takes one that is due for one more try, before it is sent; undefined when
 * another server was faster. Should this one stop in the middle, it is due
 * again after `until`.
 */
export const claimDelivery = (db: Db, row: DeliveryRow, until: number) =>
  db
    .updateTable("webhook_deliveries")
    .set({ tries: row.tries + 1, next_at: new Date(until) })
    .where("id", "=", row.id)
    .where("result", "=", "WAITING")
    .where("tries", "=", row.tries)
    .returningAll()
    .executeTakeFirst();

/** What a try came to. What was sent isn't kept once it is over. */
export async function endTry(
  db: Db,
  row: DeliveryRow,
  change: Pick<DeliveryRow, "result" | "status" | "reason" | "next_at">,
): Promise<void> {
  const changed = await db
    .updateTable("webhook_deliveries")
    .set({
      ...change,
      ...(change.result !== "WAITING" && { body_sealed: null }),
    })
    .where("id", "=", row.id)
    .where("result", "=", "WAITING")
    .returning("id")
    .executeTakeFirst();
  if (changed) await noteLast(db, row.webhook_id, row.at, change.result);
}

export async function forgetOld(db: Db, now: number): Promise<void> {
  await db
    .deleteFrom("webhook_deliveries")
    .where("at", "<", new Date(now - KEEP_DELIVERIES_MS))
    .execute();
  // Whatever comes again after this is too old to be news anyway.
  await db
    .deleteFrom("webhook_comments")
    .where("at", "<", new Date(now - DAY_MS))
    .execute();
  await forgetOldArrivals(db, now);
}
