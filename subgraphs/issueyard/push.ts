import type { IRelationalDb } from "@powerhousedao/shared/processors";
import {
  Notifier,
  notifierNow,
  onInboxChanged,
  pushRows,
} from "../../processors/notifier/index.js";
import { invalid } from "./errors.js";
import type { IssueyardSubgraph } from "./index.js";
import { requireOwnedWorkspace } from "./owner-guard.js";
import { readable } from "./reads.js";
import {
  makeKeys,
  sendPush,
  validDevice,
  type Device,
  type Keys,
} from "./web-push.js";

type Subscription = Device & { path: string };
type Store = {
  push_keys: Keys & { id: string };
  push_devices: Subscription & { owner: string; since: Date };
};

async function open(sub: IssueyardSubgraph) {
  const db = await sub.relationalDb.createNamespace<Store>("issueyard-push");
  await db.schema
    .createTable("push_keys")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("public_key", "text", (c) => c.notNull())
    .addColumn("private_key", "text", (c) => c.notNull())
    .execute();
  await db.schema
    .createTable("push_devices")
    .ifNotExists()
    .addColumn("owner", "text", (c) => c.notNull())
    .addColumn("endpoint", "text", (c) => c.primaryKey())
    .addColumn("auth", "text", (c) => c.notNull())
    .addColumn("p256dh", "text", (c) => c.notNull())
    .addColumn("path", "text", (c) => c.notNull())
    .addColumn("since", "timestamptz", (c) => c.notNull())
    .execute();
  await db.schema
    .createIndex("push_devices_owner")
    .ifNotExists()
    .on("push_devices")
    .column("owner")
    .execute();
  return db;
}

// Connect scopes the worker to a hash of this public key. Each account can
// stop one workspace without touching another workspace or Power Chat.
const ownerOf = (workspace: string, address: string) =>
  JSON.stringify([workspace, address]);
async function keys(db: IRelationalDb<Store>, id: string) {
  const read = () =>
    db
      .selectFrom("push_keys")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirst();
  const existing = await read();
  if (existing) return existing;
  await db
    .insertInto("push_keys")
    .values({ id, ...makeKeys() })
    .onConflict((c) => c.column("id").doNothing())
    .execute();
  return (await read())!;
}

const events: Record<string, string> = {
  assigned: "Assigned to you",
  mentioned: "You were mentioned",
  commented: "New comment",
  reacted: "New reaction",
  status_changed: "Status changed",
  plan_ready: "Plan ready for review",
  plan_commented: "New plan comment",
  agent_started: "Agent started",
  github_conflict: "GitHub conflict",
  sync_error: "Sync failed",
  edit_not_applied: "Edit not applied",
  forged_operation: "Unverified operation",
  sync_stuck: "Sync stalled",
};

/** Operations older than this are history or late sync, not live push news. */
const MAX_PUSH_AGE_MS = 5 * 60 * 1000;

/** Refusals in a row after which a device is forgotten, as in Power Chat. */
const GONE_AFTER = 3;

export class InboxPush {
  private refused = new Map<string, number>();
  private opening?: Promise<IRelationalDb<Store>>;
  private readonly sub: IssueyardSubgraph;
  private readonly send: typeof sendPush;

  constructor(sub: IssueyardSubgraph, send: typeof sendPush = sendPush) {
    this.sub = sub;
    this.send = send;
  }

  private store() {
    return (this.opening ??= open(this.sub).catch((error) => {
      this.opening = undefined;
      throw error;
    }));
  }

  private async owner(request: unknown, workspace: string) {
    await requireOwnedWorkspace(this.sub.adminContext(request), workspace);
    return ownerOf(
      workspace,
      (await this.sub.scope(request, workspace)).viewer,
    );
  }

  async publicKey(request: unknown, workspace: string) {
    const owner = await this.owner(request, workspace);
    return (await keys(await this.store(), owner)).public_key;
  }

  async set(
    request: unknown,
    workspace: string,
    endpoint: string,
    device?: Omit<Subscription, "endpoint">,
  ) {
    const owner = await this.owner(request, workspace);
    const db = await this.store();
    if (!device) {
      await db
        .deleteFrom("push_devices")
        .where("owner", "=", owner)
        .where("endpoint", "=", endpoint)
        .execute();
      return true;
    }
    const { auth, p256dh, path } = device;
    if (
      !validDevice({ endpoint, auth, p256dh }) ||
      path.length > 512 ||
      !/^\/(?!\/)[^?\\\s]*$/.test(path)
    )
      invalid("endpoint", "Invalid push subscription.");
    const saved = await db
      .insertInto("push_devices")
      .values({ endpoint, owner, auth, p256dh, path, since: notifierNow() })
      .onConflict((c) =>
        c
          .column("endpoint")
          .doUpdateSet({ auth, p256dh, path })
          .where("push_devices.owner", "=", owner),
      )
      .returning("owner")
      .executeTakeFirst();
    if (!saved) return false;
    // Keep at most ten devices per person and workspace, as Power Chat does.
    const extra = await db
      .selectFrom("push_devices")
      .select("endpoint")
      .where("owner", "=", owner)
      .orderBy("since", "desc")
      .orderBy("endpoint")
      .offset(10)
      .execute();
    if (extra.length)
      await db
        .deleteFrom("push_devices")
        .where("owner", "=", owner)
        .where(
          "endpoint",
          "in",
          extra.map((row) => row.endpoint),
        )
        .execute();
    return true;
  }

  watch(delay = 5000) {
    const pending = new Map<
      string,
      {
        timer: ReturnType<typeof setTimeout>;
        ids: string[];
        times: Map<string, Date>;
      }
    >();
    const stop = onInboxChanged((workspace, _, inserted) => {
      const nowMs = notifierNow().getTime();
      for (const { address, id, at } of inserted ?? []) {
        if (at && nowMs - at.getTime() > MAX_PUSH_AGE_MS) continue;
        const owner = ownerOf(workspace, address);
        let batch = pending.get(owner);
        if (!batch) {
          const ids: string[] = [];
          const times = new Map<string, Date>();
          const timer = setTimeout(() => {
            pending.delete(owner);
            // A transport failure must never retry the originating operation or log device secrets.
            void this.deliver(workspace, address, ids, times).catch(() => {});
          }, delay);
          batch = { timer, ids, times };
          pending.set(owner, batch);
        }
        batch.ids.push(id);
        if (at) batch.times.set(id, at);
      }
    });
    return () => {
      stop();
      for (const batch of pending.values()) clearTimeout(batch.timer);
    };
  }

  async deliver(
    workspace: string,
    address: string,
    ids: string[],
    times?: ReadonlyMap<string, Date>,
  ) {
    if (!ids.length) return;
    const owner = ownerOf(workspace, address);
    const db = await this.store();
    const devices = await db
      .selectFrom("push_devices")
      .selectAll()
      .where("owner", "=", owner)
      .execute();
    if (!devices.length) return;
    const pair = await keys(db, owner);
    const request = { user: { address } };
    await requireOwnedWorkspace(this.sub.adminContext(request), workspace);
    const scope = await this.sub.scope(request, workspace);
    const rows = await pushRows(
      Notifier.query("", this.sub.relationalDb),
      {
        workspaceId: workspace,
        address,
        driveIds: scope.drives.map((d) => d.driveId),
      },
      ids,
    );
    const issues = rows.flatMap((row) => (row.issue_id ? [row.issue_id] : []));
    const readableIssues = new Map(
      issues.length
        ? (
            await this.sub
              .index()
              .selectFrom("issues")
              .innerJoin("projects", "projects.id", "issues.project_id")
              .where("projects.workspace_id", "=", workspace)
              .select(["issues.id", "issues.key", "issues.project_id"])
              .where("issues.id", "in", issues)
              .where(readable(scope, "issues", "id"))
              .execute()
          ).map((i) => [i.id, i] as const)
        : [],
    );
    const nowMs = notifierNow().getTime();
    await Promise.allSettled(
      devices.map(async (device) => {
        const sinceMs = new Date(device.since).getTime();
        const visible = rows.filter((row) => {
          const atMs = (
            times?.get(row.id) ?? new Date(row.created_at)
          ).getTime();
          return (
            atMs >= sinceMs &&
            nowMs - atMs <= MAX_PUSH_AGE_MS &&
            (!row.issue_id ||
              readableIssues.get(row.issue_id)?.project_id === row.project_id)
          );
        });
        const first = visible[0];
        if (!first) return;
        const issue = first.issue_id && readableIssues.get(first.issue_id)?.key;
        const more = visible.length - 1;
        const status = await this.send(pair, device, {
          title: issue ? `Issueyard · ${issue}` : "Issueyard",
          body:
            (events[first.type] ?? "Inbox update") +
            (more ? ` and ${more} more` : ""),
          tag: "issueyard-" + pair.public_key,
          path:
            device.path +
            (issue
              ? "/issue/" + encodeURIComponent(issue)
              : "/inbox?item=" + encodeURIComponent(first.id)),
        });
        // New addresses are sometimes refused at first: only a device that is
        // refused each time is gone.
        const refused =
          status === 404 || status === 410
            ? (this.refused.get(device.endpoint) ?? 0) + 1
            : 0;
        if (refused) this.refused.set(device.endpoint, refused);
        else this.refused.delete(device.endpoint);
        if (refused >= GONE_AFTER) {
          this.refused.delete(device.endpoint);
          await db
            .deleteFrom("push_devices")
            .where("owner", "=", owner)
            .where("endpoint", "=", device.endpoint)
            .execute();
        }
      }),
    );
  }
}
