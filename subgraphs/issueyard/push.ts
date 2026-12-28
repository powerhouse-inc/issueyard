import {
  Notifier,
  notifierNow,
  onInboxChanged,
  PushDevices,
  pushRows,
  sendPush,
  validDevice,
  type PushDevice,
} from "../../processors/notifier/index.js";
import { invalid } from "./errors.js";
import type { IssueyardSubgraph } from "./index.js";
import { requireOwnedWorkspace } from "./owner-guard.js";
import { readable } from "./reads.js";

// Connect scopes the worker to a hash of this public key. Each account can
// stop one workspace without touching another workspace or Power Chat.
const ownerOf = (workspace: string, address: string) =>
  JSON.stringify([workspace, address]);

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
  private readonly sub: IssueyardSubgraph;
  private readonly devices: PushDevices;
  private readonly send: typeof sendPush;

  constructor(sub: IssueyardSubgraph, send: typeof sendPush = sendPush) {
    this.sub = sub;
    this.devices = new PushDevices(sub.relationalDb);
    this.send = send;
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
    return (await this.devices.keys(owner)).public_key;
  }

  async set(
    request: unknown,
    workspace: string,
    endpoint: string,
    device?: Omit<PushDevice, "endpoint">,
  ) {
    const owner = await this.owner(request, workspace);
    if (!device) {
      await this.devices.remove(owner, endpoint);
      return true;
    }
    const { auth, p256dh, path } = device;
    if (
      !validDevice({ endpoint, auth, p256dh }) ||
      path.length > 512 ||
      !/^\/(?!\/)[^?\\\s]*$/.test(path)
    )
      invalid("endpoint", "Invalid push subscription.");
    return this.devices.save(owner, { endpoint, auth, p256dh, path });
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
    const devices = await this.devices.of(owner);
    if (!devices.length) return;
    const pair = await this.devices.keys(owner);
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
          await this.devices.remove(owner, device.endpoint);
        }
      }),
    );
  }
}
