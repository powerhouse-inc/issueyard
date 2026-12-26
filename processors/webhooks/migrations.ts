import type { IRelationalDb } from "@powerhousedao/reactor-browser";

const ID = "varchar(255)";

export async function up(db: IRelationalDb<any>): Promise<void> {
  await db.schema
    .createTable("webhooks")
    .addColumn("id", ID, (col) => col.primaryKey())
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("name", "text", (col) => col.notNull())
    .addColumn("address_sealed", "text", (col) => col.notNull())
    .addColumn("host", "text", (col) => col.notNull())
    .addColumn("secret_sealed", "text")
    .addColumn("form", "text", (col) => col.notNull())
    .addColumn("events", "text", (col) => col.notNull())
    .addColumn("only_done", "boolean", (col) => col.notNull())
    .addColumn("internal_comments", "boolean", (col) => col.notNull())
    .addColumn("all_projects", "boolean", (col) => col.notNull())
    .addColumn("project_ids", "text", (col) => col.notNull())
    .addColumn("paused", "boolean", (col) => col.notNull())
    .addColumn("made_by", ID, (col) => col.notNull())
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .addColumn("active_since", "timestamptz", (col) => col.notNull())
    .addColumn("last_at", "timestamptz")
    .addColumn("last_result", "text")
    .addColumn("left_out", "integer", (col) => col.notNull())
    .addColumn("left_out_at", "timestamptz")
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("webhooks_workspace")
    .on("webhooks")
    .column("workspace_id")
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("webhook_issues")
    .addColumn("issue_id", ID, (col) => col.primaryKey())
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("project_id", ID, (col) => col.notNull())
    .addColumn("number", "integer")
    .addColumn("title", "text", (col) => col.notNull())
    .addColumn("status_id", ID, (col) => col.notNull())
    .addColumn("assignees", "text", (col) => col.notNull())
    .addColumn("priority", "text", (col) => col.notNull())
    .addColumn("due_date", "text")
    .addColumn("head_index", "integer", (col) => col.notNull())
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("webhook_comments")
    .addColumn("comment_id", "text", (col) => col.primaryKey())
    .addColumn("at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("webhook_changes")
    .addColumn("id", "text", (col) => col.primaryKey())
    .addColumn("issue_id", ID, (col) => col.notNull())
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("doer", "text", (col) => col.notNull())
    .addColumn("changes", "text", (col) => col.notNull())
    .addColumn("project_ids", "text", (col) => col.notNull())
    .addColumn("first_at", "timestamptz", (col) => col.notNull())
    .addColumn("due_at", "timestamptz", (col) => col.notNull())
    .addColumn("version", "integer", (col) => col.notNull())
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("webhook_changes_due")
    .on("webhook_changes")
    .column("due_at")
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("webhook_deliveries")
    .addColumn("id", ID, (col) => col.primaryKey())
    .addColumn("webhook_id", ID, (col) => col.notNull())
    .addColumn("at", "timestamptz", (col) => col.notNull())
    .addColumn("position", "integer", (col) => col.notNull())
    .addColumn("event", "text", (col) => col.notNull())
    .addColumn("issue_id", ID)
    .addColumn("issue_key", "text")
    .addColumn("project_ids", "text", (col) => col.notNull())
    .addColumn("result", "text", (col) => col.notNull())
    .addColumn("status", "integer")
    .addColumn("reason", "text")
    .addColumn("tries", "integer", (col) => col.notNull())
    .addColumn("next_at", "timestamptz")
    .addColumn("body_sealed", "text")
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("webhook_deliveries_newest")
    .on("webhook_deliveries")
    .columns(["webhook_id", "at"])
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("webhook_deliveries_due")
    .on("webhook_deliveries")
    .columns(["result", "next_at"])
    .ifNotExists()
    .execute();
}
