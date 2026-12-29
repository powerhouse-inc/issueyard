/**
 * Whom the Switchboard signed an issue's changes for, such as whoever approved
 * a change of a chat's bot. The operation has no room for a name and the
 * process forgets it (behind.ts), so the history finds it here. It can't be
 * derived again from the documents: what an older version did has no row.
 */
import type { Kysely } from "kysely";
import { notifierDb } from "./api.js";
import type { DB } from "./schema.js";

export type SignedForRow = {
  actionId: string;
  address: string;
  /** By what means, such as "through the bot Helper". */
  through: string | null;
};

/** A person's newest changes that the activity of one person looks through. */
const MOST = 500;

export async function keepSignedFor(
  db: Kysely<DB>,
  row: SignedForRow & { operationId: string; issueId: string; at: Date },
): Promise<void> {
  await db
    .insertInto("signed_for")
    .values({
      action_id: row.actionId,
      operation_id: row.operationId,
      issue_id: row.issueId,
      address: row.address.toLowerCase(),
      through: row.through,
      at: row.at,
    })
    .onConflict((oc) => oc.column("action_id").doNothing())
    .execute();
}

/** Empty where no notifier runs, as on a copy of the workspace. */
export async function signedForOfIssue(
  issueId: string,
): Promise<SignedForRow[]> {
  const rows = await notifierDb()
    ?.selectFrom("signed_for")
    .select(["action_id", "address", "through"])
    .where("issue_id", "=", issueId)
    .orderBy("at")
    .execute();
  return (rows ?? []).map((row) => ({
    actionId: row.action_id,
    address: row.address,
    through: row.through,
  }));
}

/** The person behind each of these operations, by the operation's id. */
export async function signedForOperations(
  ids: readonly string[],
): Promise<Map<string, string>> {
  const db = notifierDb();
  if (!db || ids.length === 0) return new Map();
  const rows = await db
    .selectFrom("signed_for")
    .select(["operation_id", "address"])
    .where("operation_id", "in", [...ids])
    .execute();
  return new Map(rows.map((row) => [row.operation_id, row.address]));
}

/** The operations signed for this person, the newest ones. */
export async function operationsSignedFor(address: string): Promise<string[]> {
  const rows = await notifierDb()
    ?.selectFrom("signed_for")
    .select("operation_id")
    .where("address", "=", address.toLowerCase())
    .orderBy("at", "desc")
    .limit(MOST)
    .execute();
  return (rows ?? []).map((row) => row.operation_id);
}
