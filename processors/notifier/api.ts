/**
 * The notifier's module functions (18 "Writes", 11 "Index subgraph API"):
 * the index subgraph reads `notifications` and writes it only through these.
 * The factory hands the module its write handle (Q30).
 */
import type { IRelationalDb } from "@powerhousedao/reactor-browser";
import type { IRelationalQueryBuilder } from "@powerhousedao/shared/processors";
import { sql, type ExpressionBuilder, type Selectable } from "kysely";
import { systemClock, type Clock } from "../shared/index.js";
import type { Listener, NotifierEngine } from "./engine.js";
import type { DB, NotificationsTable } from "./schema.js";

/** The caller's inbox in one workspace: only rows of `driveIds` are theirs to see. */
export type InboxScope = {
  workspaceId: string;
  address: string;
  driveIds: readonly string[];
};

export type InboxFilterArgs = {
  /** Type names as stored (lower case). */
  types?: readonly string[] | null;
  projectIds?: readonly string[] | null;
  includeRead: boolean;
  includeSnoozed: boolean;
};

export type InboxPageArgs = {
  filter?: InboxFilterArgs | null;
  first: number;
  after?: string | null;
  /** `first` counts groups, and a page holds every row of its groups. */
  grouped?: boolean;
};

export type InboxRows = {
  rows: Selectable<NotificationsTable>[];
  endCursor: string | null;
  hasMore: boolean;
};

export type InboxTotals = { unread: number; newestCreatedAt: Date | null };

/** Jobs the notifier failed on and can still retry, for "Notifications are paused" (11 "How the notifier works"). */
export type NotifierStatus = {
  paused: boolean;
  count: number;
  error: string | null;
  at: Date | null;
};

/** A document whose sync status is ERROR (R5); `since` only when the platform says when it began. */
export type StuckDocument = { documentId: string; since?: Date };

const DAY_MS = 24 * 60 * 60 * 1000;
const CHUNK = 1000;

let started:
  | { db: IRelationalDb<DB>; engine: NotifierEngine; clock: Clock }
  | undefined;
const listeners = new Set<Listener>();
let stopForwarding: (() => void) | undefined;
let lister: (() => Promise<StuckDocument[]>) | undefined;

/** Called by the factory with the namespace's write handle. */
export function startNotifierStore(
  db: IRelationalDb<DB>,
  engine: NotifierEngine,
  clock: Clock,
): void {
  stopForwarding?.();
  started = { db, engine, clock };
  stopForwarding = engine.onChanged(emit);
}

export function stopNotifierStore(): void {
  stopForwarding?.();
  stopForwarding = undefined;
  started = undefined;
}

function emit(...args: Parameters<Listener>): void {
  for (const listener of listeners) listener(...args);
}

const clockNow = () => (started?.clock ?? systemClock).now();

/** The notifier's clock, for the subgraph's checks of `until` (the clock seam of 16 "Shared harnesses"). */
export const notifierNow = clockNow;

function writer() {
  if (!started) throw new Error("The notifier has not started.");
  return started.db;
}

type Db = IRelationalQueryBuilder<DB>;

/** Not hidden by a snooze that hasn't ended. */
const notSnoozed =
  (now: Date) => (eb: ExpressionBuilder<DB, "notifications">) =>
    eb.or([eb("snoozed_until", "is", null), eb("snoozed_until", "<=", now)]);

function visible(db: Db, scope: InboxScope) {
  return db
    .selectFrom("notifications")
    .where("workspace_id", "=", scope.workspaceId)
    .where("address", "=", scope.address.toLowerCase())
    .where(
      "drive_id",
      "in",
      scope.driveIds.length > 0 ? [...scope.driveIds] : [""],
    )
    .where("deleted_at", "is", null);
}

/** `created_at`, or `snoozed_until` when later: a woken item returns at the top. */
const sortAt = sql<Date>`greatest(created_at, coalesce(snoozed_until, created_at))`;

/**
 * What a row is about: its issue, else the repository or document it names,
 * else itself. Connect groups by the same rule (ui/screens/inbox/groups.ts).
 */
const groupKey = sql<string>`coalesce(issue_id, payload->>'repositoryId', payload->>'documentId', id)`;

const encode = (at: Date, id: string) =>
  Buffer.from(`${new Date(at).toISOString()}|${id}`).toString("base64url");

function decode(cursor: string): { at: string; id: string } | undefined {
  try {
    const [at, id] = Buffer.from(cursor, "base64url").toString().split("|");
    return at && id && !Number.isNaN(Date.parse(at)) ? { at, id } : undefined;
  } catch {
    return undefined;
  }
}

function filtered(db: Db, scope: InboxScope, filter?: InboxFilterArgs | null) {
  let query = visible(db, scope);
  if (filter?.types?.length)
    query = query.where("type", "in", [...filter.types]);
  if (filter?.projectIds?.length)
    query = query.where("project_id", "in", [...filter.projectIds]);
  if (filter && !filter.includeRead) query = query.where("read_at", "is", null);
  if (!filter?.includeSnoozed) query = query.where(notSnoozed(clockNow()));
  return query;
}

/** Newest first by `created_at` or `snoozed_until`, whichever is later; keyset-paged. */
export async function inboxPage(
  db: Db,
  scope: InboxScope,
  args: InboxPageArgs,
): Promise<InboxRows> {
  if (args.grouped) return groupedPage(db, scope, args);
  let query = filtered(db, scope, args.filter)
    .selectAll()
    .select(sortAt.as("sort_at"));
  const cursor = args.after ? decode(args.after) : undefined;
  if (cursor)
    query = query.where(
      sql<boolean>`(${sortAt}, id) < (${cursor.at}::timestamptz, ${cursor.id})`,
    );
  const rows = await query
    .orderBy(sortAt, "desc")
    .orderBy("id", "desc")
    .limit(args.first + 1)
    .execute();
  const page = rows.slice(0, args.first);
  const last = page.at(-1);
  return {
    rows: page.map(({ sort_at: _, ...row }) => row),
    endCursor: last ? encode(last.sort_at, last.id) : null,
    hasMore: rows.length > args.first,
  };
}

/** A page of groups, the one with the newest row first; inside a group, newest first. */
async function groupedPage(
  db: Db,
  scope: InboxScope,
  args: InboxPageArgs,
): Promise<InboxRows> {
  const newest = sql<Date>`max(${sortAt})`;
  let query = filtered(db, scope, args.filter)
    .select([groupKey.as("key"), newest.as("sort_at")])
    .groupBy(groupKey);
  const cursor = args.after ? decode(args.after) : undefined;
  if (cursor)
    query = query.having(
      sql<boolean>`(${newest}, ${groupKey}) < (${cursor.at}::timestamptz, ${cursor.id})`,
    );
  const groups = await query
    .orderBy(newest, "desc")
    .orderBy(groupKey, "desc")
    .limit(args.first + 1)
    .execute();
  const page = groups.slice(0, args.first);
  const last = page.at(-1);
  if (!last) return { rows: [], endCursor: null, hasMore: false };
  const held = new Map<string, Selectable<NotificationsTable>[]>(
    page.map((group) => [group.key, []]),
  );
  const rows = await filtered(db, scope, args.filter)
    .selectAll()
    .select(groupKey.as("key"))
    .where(groupKey, "in", [...held.keys()])
    .orderBy("created_at", "desc")
    .orderBy("id", "desc")
    .execute();
  for (const { key, ...row } of rows) held.get(key)?.push(row);
  return {
    rows: [...held.values()].flat(),
    endCursor: encode(last.sort_at, last.key),
    hasMore: groups.length > args.first,
  };
}

/** The groups with an unread row (not snoozed, not deleted, still visible) and the newest `created_at`. */
export async function inboxCount(
  db: Db,
  scope: InboxScope,
): Promise<InboxTotals> {
  const now = clockNow();
  const unread = await visible(db, scope)
    .select(sql<string>`count(distinct ${groupKey})`.as("count"))
    .where("read_at", "is", null)
    .where(notSnoozed(now))
    .executeTakeFirstOrThrow();
  const newest = await visible(db, scope)
    .select((eb) => eb.fn.max("created_at").as("newest"))
    .where(notSnoozed(now))
    .executeTakeFirstOrThrow();
  return {
    unread: Number(unread.count),
    newestCreatedAt: newest.newest ? new Date(newest.newest) : null,
  };
}

function own(caller: string, workspaceId: string) {
  return writer()
    .updateTable("notifications")
    .where("workspace_id", "=", workspaceId)
    .where("address", "=", caller.toLowerCase())
    .where("deleted_at", "is", null);
}

async function count(
  caller: string,
  workspaceId: string,
  run: () => Promise<{ numUpdatedRows: bigint }[]>,
): Promise<number> {
  const changed = (await run()).reduce(
    (sum, result) => sum + Number(result.numUpdatedRows),
    0,
  );
  if (changed > 0) emit(workspaceId, [caller.toLowerCase()]);
  return changed;
}

const chunks = <T>(items: readonly T[]) =>
  Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, i) =>
    items.slice(i * CHUNK, (i + 1) * CHUNK),
  );

export function setRead(
  caller: string,
  workspaceId: string,
  ids: readonly string[],
  read: boolean,
): Promise<number> {
  return count(caller, workspaceId, async () => {
    const q = own(caller, workspaceId).where("id", "in", [...ids]);
    return q
      .set({ read_at: read ? clockNow() : null })
      .where("read_at", read ? "is" : "is not", null)
      .execute();
  });
}

export function markAllRead(
  caller: string,
  workspaceId: string,
  filter: InboxFilterArgs | null | undefined,
): Promise<number> {
  return count(caller, workspaceId, async () => {
    const now = clockNow();
    let q = own(caller, workspaceId).where("read_at", "is", null);
    if (filter?.types?.length) q = q.where("type", "in", [...filter.types]);
    if (filter?.projectIds?.length)
      q = q.where("project_id", "in", [...filter.projectIds]);
    if (!filter?.includeSnoozed) q = q.where(notSnoozed(now));
    return q.set({ read_at: now }).execute();
  });
}

/** Hides items until `until` and marks them unread; `null` unsnoozes. */
export function snooze(
  caller: string,
  workspaceId: string,
  ids: readonly string[],
  until: Date | null,
): Promise<number> {
  return count(caller, workspaceId, async () => {
    const q = own(caller, workspaceId).where("id", "in", [...ids]);
    return until
      ? q.set({ snoozed_until: until, read_at: null }).execute()
      : q
          .set({ snoozed_until: null })
          .where("snoozed_until", "is not", null)
          .execute();
  });
}

/** Delete is soft, so a redelivered operation can't bring the row back. */
export function deleteByIds(
  caller: string,
  workspaceId: string,
  ids: readonly string[],
): Promise<number> {
  return count(caller, workspaceId, () =>
    own(caller, workspaceId)
      .where("id", "in", [...ids])
      .set({ deleted_at: clockNow() })
      .execute(),
  );
}

export function deleteWhere(
  caller: string,
  workspaceId: string,
  kind: "READ" | "COMPLETED_ISSUES",
  completedIssueIds: readonly string[],
): Promise<number> {
  return count(caller, workspaceId, async () => {
    const now = clockNow();
    if (kind === "READ")
      return own(caller, workspaceId)
        .where("read_at", "is not", null)
        .set({ deleted_at: now })
        .execute();
    const results = [];
    for (const ids of chunks(completedIssueIds))
      results.push(
        ...(await own(caller, workspaceId)
          .where("issue_id", "in", ids)
          .set({ deleted_at: now })
          .execute()),
      );
    return results;
  });
}

/** Deletes every notification a removed member holds in a workspace (04 "Removing a member"). */
export async function deleteNotificationsOf(
  workspaceId: string,
  address: string,
): Promise<void> {
  if (!started) return;
  await own(address, workspaceId).set({ deleted_at: clockNow() }).execute();
  emit(workspaceId, [address.toLowerCase()]);
}

/** Calls `listener` after a commit that changes `addresses`' rows in a workspace. */
export function onInboxChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether `address` is an owner or admin of the workspace, by the rosters the notifier follows. */
async function isAdmin(workspaceId: string, address: string): Promise<boolean> {
  if (!started) throw new Error("The notifier has not started.");
  const { access } = started.engine;
  // The last workspace the notifier stored, however old: this is read while it can't read documents.
  const workspace = await access.knownWorkspace(workspaceId);
  return (
    !!workspace &&
    (await access.admins(workspace)).includes(address.toLowerCase())
  );
}

/**
 * The failed jobs of the workspace its admins see, or null for anyone else.
 * A job whose workspace couldn't be told shows to nobody.
 */
export async function notifierStatus(
  workspaceId: string,
  caller: string,
): Promise<NotifierStatus | null> {
  if (!(await isAdmin(workspaceId, caller))) return null;
  const db = writer();
  const mine = (eb: ExpressionBuilder<DB, "notifier_errors">) =>
    eb.and([eb("entry", "is not", null), eb("workspace_id", "=", workspaceId)]);
  const { count } = await db
    .selectFrom("notifier_errors")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where(mine)
    .executeTakeFirstOrThrow();
  const latest = await db
    .selectFrom("notifier_errors")
    .select(["error", "at"])
    .where(mine)
    .orderBy("at", "desc")
    .limit(1)
    .executeTakeFirst();
  return {
    paused: Number(count) > 0,
    count: Number(count),
    error: latest?.error ?? null,
    at: latest ? new Date(latest.at) : null,
  };
}

/** Reprocesses the failed jobs of a workspace for an admin; null for anyone else. */
export async function retryNotifier(
  workspaceId: string,
  caller: string,
): Promise<{ retried: number; failed: number } | null> {
  if (!started) throw new Error("The notifier has not started.");
  const { engine } = started;
  if (!(await isAdmin(workspaceId, caller))) return null;
  return engine.retry(workspaceId);
}

/** One of the caller's own rows by id, hidden or snoozed or not; undefined when it isn't theirs or is deleted. */
export async function inboxRow(
  db: Db,
  scope: InboxScope,
  id: string,
): Promise<Selectable<NotificationsTable> | undefined> {
  return visible(db, scope).selectAll().where("id", "=", id).executeTakeFirst();
}

/** Every row of the group that holds the caller's row `id`, newest first, snoozed ones too. */
export async function inboxGroupRows(
  db: Db,
  scope: InboxScope,
  id: string,
): Promise<Selectable<NotificationsTable>[]> {
  return visible(db, scope)
    .selectAll()
    .where(
      groupKey,
      "in",
      visible(db, scope).select(groupKey.as("key")).where("id", "=", id),
    )
    .orderBy("created_at", "desc")
    .orderBy("id", "desc")
    .execute();
}

/** The notifier's write handle, for the move's export and import; undefined when the notifier isn't started. */
export function notifierDb(): IRelationalDb<DB> | undefined {
  return started?.db;
}

/** Deleted rows after 30 days, all rows after 180, failed-job rows after 30 (11 "How the notifier works"). */
export async function purgeNotifications(now: Date): Promise<void> {
  if (!started) return;
  const db = started.db;
  await db
    .deleteFrom("notifier_errors")
    .where("at", "<", new Date(now.getTime() - 30 * DAY_MS))
    .execute();
  await db
    .deleteFrom("notifications")
    .where((eb) =>
      eb.or([
        eb("deleted_at", "<", new Date(now.getTime() - 30 * DAY_MS)),
        eb("created_at", "<", new Date(now.getTime() - 180 * DAY_MS)),
      ]),
    )
    .execute();
}

/** The subgraph hands the notifier the documents whose sync is in ERROR (R5). */
export function setStuckDocumentLister(
  next: (() => Promise<StuckDocument[]>) | undefined,
): void {
  lister = next;
}

export async function stuckDocuments(): Promise<StuckDocument[]> {
  return lister ? lister() : [];
}

/** Only newly inserted rows that still belong in this reader's unread inbox. */
export async function pushRows(db: Db, scope: InboxScope, ids: string[]) {
  if (!started || ids.length === 0) return [];
  const { access } = started.engine;
  const workspace = await access.workspace(scope.workspaceId);
  if (
    !workspace ||
    !(await access.readers(workspace, undefined)).has(scope.address)
  )
    return [];
  const rows = await visible(db, scope)
    .select(["id", "type", "issue_id", "project_id", "created_at"])
    .where("id", "in", ids)
    .where("read_at", "is", null)
    .where(notSnoozed(clockNow()))
    .orderBy("created_at", "desc")
    .execute();
  const allowed = new Set<string>();
  for (const id of new Set(rows.map((row) => row.project_id))) {
    if (!id) continue;
    const project = await access.project(id);
    if (
      project?.workspaceId === scope.workspaceId &&
      (!project.restricted || project.rosterId) &&
      (await access.readers(workspace, project)).has(scope.address)
    )
      allowed.add(id);
  }
  return rows.filter((row) => !row.project_id || allowed.has(row.project_id));
}
