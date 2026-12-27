import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { sql } from "kysely";
import { expect, it } from "vitest";
import { up } from "../migrations.js";
import type { DB } from "../schema.js";

it("creates the webhooks' tables, and again changes nothing", async () => {
  const db = createTestRelationalDb();
  try {
    const store = await db.createNamespace<DB>("Webhooks");
    await up(store);
    await up(store);
    const { rows } = await sql<{ table_name: string }>`
      select table_name from information_schema.tables
      where table_name like 'webhook%' order by table_name`.execute(store);
    expect(rows.map((row) => row.table_name)).toEqual([
      "webhook_arrivals",
      "webhook_changes",
      "webhook_comments",
      "webhook_deliveries",
      "webhook_doings",
      "webhook_incoming",
      "webhook_issues",
      "webhook_refs",
      "webhooks",
    ]);
  } finally {
    await db.destroy();
  }
}, 30_000);
