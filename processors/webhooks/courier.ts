/**
 * Makes messages of what was gathered and sends them (11 "Webhooks"). What
 * waits lies in the tables, so a restart loses nothing and sends nothing
 * twice; several servers on one database each take what another hasn't.
 */
import { randomUUID } from "node:crypto";
import type { Access, WorkspaceAccess } from "../notifier/index.js";
import { type Clock, type DocumentReader } from "../shared/index.js";
import { bodyOf, eventOf, type Telling } from "./body.js";
import {
  inTheEnd,
  isNothing,
  wantedOf,
  type Changes,
  type Doer,
} from "./changes.js";
import {
  CLAIM_MS,
  LOOK_MS,
  NUMBER_MS,
  RETRY_MS,
  TOO_LATE_MS,
  webhookKey,
} from "./config.js";
import { kindOf, logWebhooks } from "./log.js";
import {
  newsOf,
  type IssueState,
  type ProjectState,
  type WorkspaceState,
} from "./names.js";
import { eventsOf } from "./news.js";
import type { Find } from "./public-post.js";
import { mayTell, stopOf } from "./rights.js";
import { openText, sealText } from "./seal.js";
import { deliver } from "./send.js";
import {
  addDelivery,
  claimDelivery,
  DAY_MS,
  dueDeliveries,
  endTry,
  eventsIn,
  forgetOld,
  idsIn,
  isOverLimit,
  webhookById,
  webhooksOf,
  type ChangesRow,
  type Db,
  type DeliveryRow,
  type WebhookRow,
} from "./store.js";

const DONE = new Set(["COMPLETED", "CANCELED"]);

type Host = {
  db: Db;
  access: Access;
  read: DocumentReader;
  clock: Clock;
  /** The workspace, only when this server owns it. */
  owned: (workspaceId: string) => Promise<WorkspaceAccess | undefined>;
  named: () => ReadonlySet<string>;
  find?: Find;
};

export class Courier {
  private readonly host: Host;
  private cancel: (() => void) | undefined;
  private wakesAt = Number.POSITIVE_INFINITY;
  /** An earlier wake takes the place of a later one, so each look asks for these again. */
  private readonly retries = new Set<number>();
  private stopped = false;
  private looking: Promise<void> | undefined;
  private again = false;
  private tidiedAt = 0;
  private position = 0;
  /** One after the other for each webhook, so that messages keep their order. */
  private readonly sending = new Map<string, Promise<void>>();

  constructor(host: Host) {
    this.host = host;
  }

  start(): void {
    this.wakeAt(this.host.clock.nowMs());
  }

  stop(): void {
    this.stopped = true;
    this.cancel?.();
  }

  /** Looks at the latest then. */
  wakeAt(ms: number): void {
    if (this.stopped || ms >= this.wakesAt) return;
    this.cancel?.();
    this.wakesAt = ms;
    const delay = Math.max(0, ms - this.host.clock.nowMs());
    this.cancel = this.host.clock.after(delay, () => {
      this.wakesAt = Number.POSITIVE_INFINITY;
      void this.look();
    });
  }

  /** Does everything that is due, once; another call meanwhile makes it look again. */
  look(): Promise<void> {
    if (this.looking) {
      this.again = true;
      return this.looking;
    }
    this.looking = (async () => {
      do {
        this.again = false;
        for (const at of this.retries)
          if (at <= this.host.clock.nowMs()) this.retries.delete(at);
        for (const step of ["tidy", "tellLeftOut", "make", "send"] as const)
          try {
            await this[step]();
          } catch (error) {
            logWebhooks("look_failed", { error: kindOf(error) }, "warn");
          }
      } while (this.again && !this.stopped);
    })().finally(() => {
      this.looking = undefined;
      this.wakeAt(this.host.clock.nowMs() + LOOK_MS);
      for (const at of this.retries) this.wakeAt(at);
    });
    return this.looking;
  }

  /** Until nothing is on its way any more, for tests. */
  async settled(): Promise<void> {
    await this.looking;
    await Promise.all(this.sending.values());
  }

  private async tidy(): Promise<void> {
    const now = this.host.clock.nowMs();
    if (now - this.tidiedAt < DAY_MS / 24) return;
    this.tidiedAt = now;
    await forgetOld(this.host.db, now);
  }

  // ---- From changes to messages ----

  private async make(): Promise<void> {
    const { db, clock } = this.host;
    const due = await db
      .selectFrom("webhook_changes")
      .selectAll()
      .where("due_at", "<=", clock.now())
      .orderBy("first_at")
      .limit(500)
      .execute();
    for (const row of due)
      try {
        await this.makeOf(row);
      } catch (error) {
        logWebhooks(
          "message_failed",
          { issueId: row.issue_id, error: kindOf(error) },
          "warn",
        );
        // Looked at again soon, until it is too old.
        await this.wait(row, 10_000);
      }
    const next = await db
      .selectFrom("webhook_changes")
      .select("due_at")
      .orderBy("due_at")
      .limit(1)
      .executeTakeFirst();
    if (next) this.wakeAt(new Date(next.due_at).getTime());
  }

  private async wait(row: { id: string; version: number }, ms: number) {
    await this.host.db
      .updateTable("webhook_changes")
      .set({ due_at: new Date(this.host.clock.nowMs() + ms) })
      .where("id", "=", row.id)
      .where("version", "=", row.version)
      .execute();
  }

  private async makeOf(row: ChangesRow): Promise<void> {
    const { db, access, clock, owned, read } = this.host;
    const now = clock.nowMs();
    const first = new Date(row.first_at).getTime();
    const changes = inTheEnd(JSON.parse(row.changes) as Changes);
    const workspace = await owned(row.workspace_id);
    const drop = () => this.take(db, row);
    if (!workspace || isNothing(changes) || now - first > TOO_LATE_MS) {
      await drop();
      return;
    }

    const issue = (await read(row.issue_id))?.state.global as
      | IssueState
      | undefined;
    if (!issue && !changes.deleted) return this.wait(row, 10_000);
    // The allocator numbers a new issue a moment after it is made.
    if (issue && issue.number == null && now - first < NUMBER_MS)
      return this.wait(row, 1_000);
    const projectIds = [
      ...new Set([...idsIn(row), ...(issue ? [issue.projectId] : [])]),
    ];
    const projectId = issue?.projectId ?? projectIds.at(-1)!;
    const project = (await read(projectId))?.state.global as
      | ProjectState
      | undefined;
    const itself = (await read(row.workspace_id))?.state.global as
      | WorkspaceState
      | undefined;
    if (!project || !itself) return this.wait(row, 10_000);

    const isDone = (statusId: string) =>
      DONE.has(
        project.statuses.find((one) => one.id === statusId)?.category ?? "",
      );
    const made: { webhook: WebhookRow; told: Telling; key: string | null }[] =
      [];
    for (const webhook of await webhooksOf(db, row.workspace_id)) {
      if (webhook.paused || new Date(webhook.active_since).getTime() > first)
        continue;
      const wanted = wantedOf(
        changes,
        {
          events: eventsIn(webhook),
          onlyDone: webhook.only_done,
          internalComments: webhook.internal_comments,
        },
        isDone,
      );
      if (isNothing(wanted)) continue;
      if (await stopOf(webhook, workspace, access)) continue;
      if (!(await mayTell(webhook, projectIds, workspace, access))) continue;
      const news = newsOf({
        at: new Date(first),
        issueId: row.issue_id,
        doer: JSON.parse(row.doer) as Doer,
        changes: wanted,
        workspaceId: row.workspace_id,
        workspace: itself,
        access: workspace,
        project: { ...project, id: projectId },
        issue,
      });
      // Such as a comment that was deleted again.
      if (eventsOf(news).length === 0) continue;
      made.push({ webhook, told: { is: "news", news }, key: news.issue.key });
    }

    await db.transaction().execute(async (trx) => {
      // Changed or taken since it was read: whoever has it now goes on.
      if (!(await this.take(trx, row))) return;
      for (const { webhook, told, key } of made) {
        const [current] = await trx
          .selectFrom("webhooks")
          .select(["id", "left_out"])
          .where("id", "=", webhook.id)
          .forUpdate()
          .execute();
        if (!current) continue;
        if (current.left_out > 0 || (await isOverLimit(trx, webhook.id, now)))
          await trx
            .updateTable("webhooks")
            .set({
              left_out: current.left_out + 1,
              ...(current.left_out === 0 && { left_out_at: new Date(now) }),
            })
            .where("id", "=", webhook.id)
            .execute();
        else
          await addDelivery(
            trx,
            this.deliveryOf(webhook, told, {
              issueId: row.issue_id,
              key,
              projectIds,
            }),
          );
      }
    });
  }

  private async take(db: Db, row: { id: string; version: number }) {
    const taken = await db
      .deleteFrom("webhook_changes")
      .where("id", "=", row.id)
      .where("version", "=", row.version)
      .returning("id")
      .executeTakeFirst();
    return taken !== undefined;
  }

  private deliveryOf(
    webhook: WebhookRow,
    told: Telling,
    about: { issueId: string; key: string | null; projectIds: string[] } | null,
  ): DeliveryRow {
    const key = webhookKey();
    if (!key) throw new Error("No key to seal with.");
    const id = randomUUID();
    const now = this.host.clock.now();
    const address =
      told.is === "news" &&
      webhook.form === "CHAT" &&
      openText(webhook.address_sealed, key);
    const path = address ? new URL(address).pathname : undefined;
    return {
      id,
      webhook_id: webhook.id,
      at: now,
      position: this.position++,
      event: eventOf(told),
      issue_id: about?.issueId ?? null,
      issue_key: about?.key ?? null,
      project_ids: JSON.stringify(about?.projectIds ?? []),
      result: "WAITING",
      status: null,
      reason: null,
      tries: 0,
      next_at: now,
      body_sealed: sealText(bodyOf(told, id, webhook, path), key),
    };
  }

  /** One line for all that was over the limit, once there is room again. */
  private async tellLeftOut(): Promise<void> {
    const { db, access, clock, owned, read } = this.host;
    const now = clock.nowMs();
    const rows = await db
      .selectFrom("webhooks")
      .selectAll()
      .where("left_out", ">", 0)
      .execute();
    for (const webhook of rows) {
      const since = new Date(webhook.left_out_at ?? now).getTime();
      if (now < since + 60_000) {
        this.wakeAt(since + 60_000);
        continue;
      }
      const workspace = await owned(webhook.workspace_id);
      const itself = (await read(webhook.workspace_id))?.state.global as
        | WorkspaceState
        | undefined;
      const isTold =
        workspace &&
        itself &&
        !webhook.paused &&
        !(await stopOf(webhook, workspace, access));
      await db.transaction().execute(async (trx) => {
        const cleared = await trx
          .updateTable("webhooks")
          .set({ left_out: 0, left_out_at: null })
          .where("id", "=", webhook.id)
          .where("left_out", "=", webhook.left_out)
          .returning("id")
          .executeTakeFirst();
        if (!cleared || !isTold) return;
        const { name, slug } = itself;
        await addDelivery(
          trx,
          this.deliveryOf(
            webhook,
            {
              is: "left_out",
              count: webhook.left_out,
              at: clock.now().toISOString(),
              workspace: { id: webhook.workspace_id, name, slug },
            },
            null,
          ),
        );
      });
    }
  }

  // ---- Sending ----

  private async send(): Promise<void> {
    const due = await dueDeliveries(this.host.db, this.host.clock.nowMs());
    const byWebhook = new Map<string, DeliveryRow[]>();
    for (const row of due)
      byWebhook.set(row.webhook_id, [
        ...(byWebhook.get(row.webhook_id) ?? []),
        row,
      ]);
    for (const [id, rows] of byWebhook) {
      if (this.sending.has(id)) continue;
      const run = (async () => {
        for (const row of rows) if (!this.stopped) await this.tryOnce(row);
      })()
        .catch((error: unknown) =>
          logWebhooks(
            "send_failed",
            { webhookId: id, error: kindOf(error) },
            "warn",
          ),
        )
        .finally(() => {
          this.sending.delete(id);
          // What was added behind these, or is due again.
          this.wakeAt(this.host.clock.nowMs() + 1_000);
        });
      this.sending.set(id, run);
    }
  }

  private async tryOnce(row: DeliveryRow): Promise<void> {
    const { db, clock } = this.host;
    const claimed = await claimDelivery(db, row, clock.nowMs() + CLAIM_MS);
    if (!claimed) return;
    const outcome = await this.outcomeOf(claimed);
    if (outcome.is === "sent") {
      await endTry(db, claimed, {
        result: "SENT",
        status: outcome.status,
        reason: null,
        next_at: null,
      });
      return;
    }
    const { status, reason } = outcome;
    const wait = RETRY_MS[claimed.tries - 1];
    const next = clock.nowMs() + (wait ?? 0);
    const isLast =
      outcome.is === "refused" ||
      claimed.event === "test" ||
      wait === undefined ||
      next > new Date(claimed.at).getTime() + TOO_LATE_MS;
    await endTry(db, claimed, {
      result: isLast ? "FAILED" : "WAITING",
      status,
      reason,
      next_at: isLast ? null : new Date(next),
    });
    if (isLast)
      logWebhooks("not_delivered", {
        webhookId: claimed.webhook_id,
        deliveryId: claimed.id,
        status,
        tries: claimed.tries,
      });
    else {
      this.retries.add(next);
      this.wakeAt(next);
    }
  }

  /** Whether it may still go is asked at each try: roles and settings change meanwhile. */
  private async outcomeOf(row: DeliveryRow) {
    const { access, clock, db, find, named, owned } = this.host;
    const refused = (reason: string) =>
      ({ is: "refused", status: null, reason }) as const;
    if (clock.nowMs() - new Date(row.at).getTime() > TOO_LATE_MS)
      return refused("The server was away for too long.");
    const webhook = await webhookById(db, row.webhook_id);
    if (!webhook) return refused("The webhook was removed.");
    if (row.event !== "test") {
      if (webhook.paused) return refused("The webhook was paused.");
      const workspace = await owned(webhook.workspace_id);
      if (!workspace)
        return refused("The workspace isn't on this server any more.");
      const stop = await stopOf(webhook, workspace, access);
      if (stop === "MAKER_LEFT")
        return refused("Whoever made the webhook isn't an admin any more.");
      if (!(await mayTell(webhook, idsIn(row), workspace, access)))
        return refused("The webhook isn't for this project any more.");
    }
    const key = webhookKey();
    const address = key && openText(webhook.address_sealed, key);
    const body = key && row.body_sealed && openText(row.body_sealed, key);
    const secret =
      webhook.secret_sealed && key
        ? openText(webhook.secret_sealed, key)
        : null;
    if (!address || !body || secret === undefined)
      return refused("The server's key changed. Enter the address again.");
    return deliver(
      { address, secret },
      { id: row.id, event: row.event, body },
      { named: named(), find },
    );
  }

  /** Sends a test at once, and says how it went. */
  async test(
    webhook: WebhookRow,
    by: string,
    workspace: { id: string; name: string; slug: string },
  ): Promise<DeliveryRow> {
    const { db, clock } = this.host;
    const at = clock.now().toISOString();
    const row = this.deliveryOf(
      webhook,
      { is: "test", by, at, workspace },
      null,
    );
    await addDelivery(db, row);
    await this.tryOnce(row);
    return db
      .selectFrom("webhook_deliveries")
      .selectAll()
      .where("id", "=", row.id)
      .executeTakeFirstOrThrow();
  }
}
