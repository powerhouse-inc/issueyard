/**
 * The webhooks that other services post to (11 "Coming in"): what the index
 * subgraph shows and changes of them, and what its route asks before it lets
 * a delivery write. The one who made a webhook answers for it. The secret end
 * of an address is given away once, when it is made, and only its hash stays.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { WEBHOOK_NAME_MAX } from "../../document-models/shared/webhook-label.js";
import type { WorkspaceAccess } from "../notifier/index.js";
import {
  checkedName,
  checkedSecret,
  invalid,
  startedWebhooks,
  WebhookRefused,
  webhooks,
  workspaceOf,
} from "./api.js";
import {
  IN_A_ROW,
  IN_A_ROW_MS,
  LONGEST_CHAIN,
  MAX_WEBHOOKS,
  QUIET_MS,
  webhookKey,
} from "./config.js";
import {
  arrivalsOf,
  hashOf,
  incomingByToken,
  incomingOf,
  lastDoings,
  noteDoing,
  removeIncoming,
  type IncomingRow,
} from "./incoming-store.js";
import { issueUrl, type WorkspaceState } from "./names.js";
import { mayRead } from "./rights.js";
import type { Arrival } from "./schema.js";
import { openText } from "./seal.js";

const PRIORITIES = ["URGENT", "HIGH", "MEDIUM", "LOW", "NONE"] as const;
export type Priority = (typeof PRIORITIES)[number];

/** Left out, a field stays as it is; null takes it away. */
export type IncomingInput = {
  name?: string | null;
  projectId?: string | null;
  statusId?: string | null;
  priority?: Priority | null;
  labelIds?: readonly string[] | null;
  assignee?: string | null;
  /** Empty takes it away. */
  secret?: string | null;
};

/** Why nothing comes in although nobody paused it. */
export type IncomingStop = "MAKER_LEFT" | "PROJECT_GONE" | "SECRET_UNREADABLE";

export type IncomingInfo = {
  id: string;
  name: string;
  /** Null when the caller can't open it. */
  projectId: string | null;
  statusId: string | null;
  priority: Priority;
  labelIds: string[];
  assignee: string | null;
  hasSecret: boolean;
  paused: boolean;
  stopped: IncomingStop | null;
  madeBy: string;
  createdAt: Date;
  lastAt: Date | null;
  lastResult: Arrival | null;
};

export type IncomingMade = { webhook: IncomingInfo; token: string };

export type ArrivalInfo = {
  id: string;
  at: Date;
  result: Arrival;
  reason: string | null;
  issueId: string | null;
  issueKey: string | null;
  count: number;
};

type ProjectState = {
  key: string;
  statuses: { id: string }[];
  labels: { id: string }[];
  archivedAt?: string | null;
};

const projectOf = async (id: string) =>
  (await webhooks().read(id))?.state.global as ProjectState | undefined;

async function rowOf(workspaceId: string, id: string): Promise<IncomingRow> {
  const row = (await incomingOf(webhooks().db, workspaceId)).find(
    (one) => one.id === id,
  );
  if (!row)
    throw new WebhookRefused(
      "WEBHOOK_NOT_FOUND",
      "The workspace has no webhook with this id.",
    );
  return row;
}

async function stopOf(
  row: IncomingRow,
  workspace: WorkspaceAccess,
): Promise<IncomingStop | null> {
  const { access } = webhooks();
  if (!(await access.admins(workspace)).includes(row.made_by))
    return "MAKER_LEFT";
  const project = await access.project(row.project_id);
  if (
    project?.workspaceId !== workspace.id ||
    project.restricted ||
    ((await projectOf(row.project_id))?.archivedAt ?? null) !== null
  )
    return "PROJECT_GONE";
  return secretOf(row) === undefined ? "SECRET_UNREADABLE" : null;
}

/** What it is signed with, null for nothing, undefined when it can't be read. */
function secretOf(row: IncomingRow): string | null | undefined {
  if (row.secret_sealed === null) return null;
  const key = webhookKey();
  return key && openText(row.secret_sealed, key);
}

async function infoOf(
  row: IncomingRow,
  workspace: WorkspaceAccess,
  caller: string,
): Promise<IncomingInfo> {
  const { access } = webhooks();
  return {
    id: row.id,
    name: row.name,
    projectId: (await mayRead(caller, row.project_id, workspace, access))
      ? row.project_id
      : null,
    statusId: row.status_id,
    priority: row.priority as Priority,
    labelIds: JSON.parse(row.label_ids) as string[],
    assignee: row.assignee,
    hasSecret: row.secret_sealed !== null,
    paused: row.paused,
    stopped: await stopOf(row, workspace),
    madeBy: row.made_by,
    createdAt: new Date(row.created_at),
    lastAt: row.last_at && new Date(row.last_at),
    lastResult: row.last_result,
  };
}

// ---- Settings ----

export async function listIncoming(
  workspaceId: string,
  caller: string,
): Promise<IncomingInfo[]> {
  const workspace = await workspaceOf(workspaceId);
  const rows = await incomingOf(webhooks().db, workspaceId);
  return Promise.all(rows.map((row) => infoOf(row, workspace, caller)));
}

export async function listArrivals(
  workspaceId: string,
  id: string,
  caller: string,
): Promise<ArrivalInfo[]> {
  const workspace = await workspaceOf(workspaceId);
  const { access, clock, db } = webhooks();
  await rowOf(workspaceId, id);
  const rows = await arrivalsOf(db, id, clock.nowMs());
  const keys = new Map<string, Promise<string | undefined>>();
  const keyOf = (projectId: string) => {
    const known =
      keys.get(projectId) ??
      mayRead(caller, projectId, workspace, access).then(async (open) =>
        open ? (await projectOf(projectId))?.key : undefined,
      );
    keys.set(projectId, known);
    return known;
  };
  return Promise.all(
    rows.map(async (row) => {
      const key = await keyOf(row.now_in ?? row.project_id);
      return {
        id: row.id,
        at: new Date(row.at),
        result: row.result,
        reason: row.reason,
        issueId: key === undefined ? null : row.issue_id,
        issueKey:
          key === undefined || row.number === null
            ? null
            : `${key}-${row.number}`,
        count: row.count,
      };
    }),
  );
}

/** What the input makes of a webhook, each part of it checked. */
async function checked(
  input: IncomingInput,
  held: IncomingRow | undefined,
  workspace: WorkspaceAccess,
  caller: string,
) {
  const { access } = webhooks();
  const name = checkedName(
    (input.name ?? held?.name ?? "").replace(/[\p{C}`*_[\]<>@]+/gu, " "),
    WEBHOOK_NAME_MAX,
  );
  const projectId = input.projectId ?? held?.project_id ?? "";
  const state = (await mayRead(caller, projectId, workspace, access))
    ? await projectOf(projectId)
    : undefined;
  // Without any field somebody only takes it over, whatever became of the project.
  const isLeft = held !== undefined && input.projectId == null;
  if (!state && !isLeft)
    throw new WebhookRefused(
      "PROJECT_NOT_FOUND",
      "No project with this id, or you can't open it.",
    );
  if (!isLeft && (await access.project(projectId))?.restricted)
    throw invalid("projectId", "Nothing comes into a restricted project.");
  if (!isLeft && state?.archivedAt)
    throw invalid("projectId", "Nothing comes into an archived project.");
  const isMoved = held !== undefined && held.project_id !== projectId;
  // What belongs to another project isn't kept.
  const kept = <T>(given: T | undefined, before: T): T =>
    given !== undefined ? given : isMoved ? (null as T) : before;
  const statusId = kept(input.statusId, held?.status_id ?? null);
  const labelIds = [
    ...new Set(
      kept<readonly string[] | null>(
        input.labelIds,
        held ? (JSON.parse(held.label_ids) as string[]) : null,
      ) ?? [],
    ),
  ];
  const assignee =
    (input.assignee === undefined
      ? held?.assignee
      : input.assignee
    )?.toLowerCase() ?? null;
  if (
    state &&
    input.statusId &&
    !state.statuses.some(({ id }) => id === statusId)
  )
    throw invalid("statusId", "The project has no such status.");
  if (
    state &&
    input.labelIds &&
    !labelIds.every((id) => state.labels.some((label) => label.id === id))
  )
    throw invalid("labelIds", "The project has no such label.");
  if (
    input.assignee &&
    !(await mayRead(assignee ?? "", projectId, workspace, access))
  )
    throw invalid("assignee", "Nobody in the project has this address.");
  const priority =
    input.priority === undefined
      ? (held?.priority ?? "NONE")
      : (input.priority ?? "NONE");
  return {
    name,
    project_id: projectId,
    status_id: statusId,
    label_ids: JSON.stringify(labelIds),
    assignee,
    priority,
    ...(input.secret != null && { secret_sealed: checkedSecret(input.secret) }),
  };
}

/** 256 bits that nobody can guess: whoever knows them can post. */
const newToken = () => randomBytes(32).toString("base64url");

export async function createIncoming(
  workspaceId: string,
  input: IncomingInput,
  caller: string,
): Promise<IncomingMade> {
  const { clock, db } = webhooks();
  const workspace = await workspaceOf(workspaceId);
  const tooMany = () =>
    new WebhookRefused(
      "LIMIT_EXCEEDED",
      `A workspace has at most ${MAX_WEBHOOKS} webhooks that others post to.`,
      { argument: "webhooks", limit: MAX_WEBHOOKS },
    );
  if ((await incomingOf(db, workspaceId)).length >= MAX_WEBHOOKS)
    throw tooMany();
  const token = newToken();
  const row: IncomingRow = {
    id: randomUUID(),
    workspace_id: workspaceId,
    secret_sealed: null,
    ...(await checked(input, undefined, workspace, caller)),
    token_hash: hashOf(token),
    paused: false,
    made_by: caller,
    created_at: clock.now(),
    last_at: null,
    last_result: null,
    in_a_row: 0,
    wrote_at: null,
  };
  await db.insertInto("webhook_incoming").values(row).execute();
  // Two that were made at the same moment both saw room for one.
  const place = (await incomingOf(db, workspaceId)).findIndex(
    (one) => one.id === row.id,
  );
  if (place >= MAX_WEBHOOKS) {
    await removeIncoming(db, [row.id]);
    throw tooMany();
  }
  return { webhook: await infoOf(row, workspace, caller), token };
}

/** Changes a webhook, for which the caller answers from then on. */
export async function updateIncoming(
  workspaceId: string,
  id: string,
  input: IncomingInput,
  caller: string,
): Promise<IncomingInfo> {
  const { db } = webhooks();
  const workspace = await workspaceOf(workspaceId);
  const row = await rowOf(workspaceId, id);
  const change = await checked(input, row, workspace, caller);
  const changed = await db
    .updateTable("webhook_incoming")
    .set({ ...change, made_by: caller })
    .where("id", "=", id)
    .returningAll()
    .executeTakeFirst();
  // The issues of another project aren't its to change any more.
  if (change.project_id !== row.project_id)
    await db.deleteFrom("webhook_refs").where("webhook_id", "=", id).execute();
  return infoOf(changed ?? (await rowOf(workspaceId, id)), workspace, caller);
}

/** A new address; the old one is worth nothing from this moment on. */
export async function renewIncoming(
  workspaceId: string,
  id: string,
  caller: string,
): Promise<IncomingMade> {
  const workspace = await workspaceOf(workspaceId);
  const row = await rowOf(workspaceId, id);
  const token = newToken();
  await webhooks()
    .db.updateTable("webhook_incoming")
    .set({ token_hash: hashOf(token) })
    .where("id", "=", row.id)
    .execute();
  return { webhook: await infoOf(row, workspace, caller), token };
}

export async function pauseIncoming(
  workspaceId: string,
  id: string,
  paused: boolean,
  caller: string,
): Promise<IncomingInfo> {
  const workspace = await workspaceOf(workspaceId);
  const row = await rowOf(workspaceId, id);
  await webhooks()
    .db.updateTable("webhook_incoming")
    .set({ paused })
    .where("id", "=", row.id)
    .execute();
  return infoOf({ ...row, paused }, workspace, caller);
}

export async function removeIncomingWebhook(
  workspaceId: string,
  id: string,
): Promise<boolean> {
  await workspaceOf(workspaceId);
  const row = await rowOf(workspaceId, id);
  await removeIncoming(webhooks().db, [row.id]);
  return true;
}

// ---- What the route asks ----

export type Incoming = {
  row: IncomingRow;
  /** The drive its issues go to. */
  driveId: string;
  secret: string | null;
  /** Why it takes nothing now, or null. */
  closed: "PAUSED" | IncomingStop | null;
};

/** False until the tables are there, a moment after the server starts. */
export const takesDeliveries = () => startedWebhooks() !== undefined;

/** The webhook behind an address, or undefined for every address that is none. */
export async function incomingAt(token: string): Promise<Incoming | undefined> {
  const { db, owned } = webhooks();
  const row = await incomingByToken(db, token);
  // One whose workspace is somebody else's by now has no address either.
  const workspace = row && (await owned(row.workspace_id));
  if (!workspace) return undefined;
  return {
    row,
    driveId: workspace.driveId,
    secret: secretOf(row) ?? null,
    closed: row.paused ? "PAUSED" : await stopOf(row, workspace),
  };
}

/** Whether an issue wasn't deleted, also one that the webhook's maker can't open. */
export const isThere = async (issueId: string) =>
  (await webhooks().read(issueId)) !== undefined;

/** Where an issue is to be seen; null while nobody told this server. */
export async function urlOf(
  workspaceId: string,
  key: string,
): Promise<string | null> {
  const state = (await webhooks().read(workspaceId))?.state.global as
    | WorkspaceState
    | undefined;
  return state ? issueUrl(workspaceId, state.slug, key) : null;
}

const has = (text: string, key: string) =>
  new RegExp(`(?<![A-Za-z0-9])${key}(?![0-9])`, "i").test(text);

/**
 * Whether what is written now may be told to other services. News of it can
 * come back here through one of them, and would then go round for ever (14
 * §7). Two things give that away: what comes in names an issue that a webhook
 * just wrote to, which itself named one, and so on; or something came in
 * again and again as fast as news travel. Then it is still written, but told
 * no further, and the round ends there.
 */
export async function noteWriting(
  row: IncomingRow,
  body: string,
  issueId: string,
  actionIds: readonly string[],
  projects: readonly { id: string; key: string }[],
): Promise<{ isTold: boolean }> {
  const { clock, db } = webhooks();
  const now = clock.nowMs();
  let depth = 1;
  for (const one of await lastDoings(db, row.workspace_id, now)) {
    if (one.depth < depth) continue;
    const key = projects.find(({ id }) => id === one.project_id)?.key;
    if (
      body.includes(one.issue_id) ||
      (key && one.number !== null && has(body, `${key}-${one.number}`))
    )
      depth = one.depth + 1;
  }
  const held = await db
    .selectFrom("webhook_incoming")
    .select(["in_a_row", "wrote_at"])
    .where("id", "=", row.id)
    .executeTakeFirst();
  const since = held?.wrote_at
    ? now - new Date(held.wrote_at).getTime()
    : Number.POSITIVE_INFINITY;
  // Faster than news go out it is no answer to them.
  const inARow =
    since > IN_A_ROW_MS
      ? 0
      : (held?.in_a_row ?? 0) + (since >= QUIET_MS ? 1 : 0);
  await db
    .updateTable("webhook_incoming")
    .set({ in_a_row: inARow, wrote_at: new Date(now) })
    .where("id", "=", row.id)
    .execute();
  const isTold = depth <= LONGEST_CHAIN && inARow < IN_A_ROW;
  await noteDoing(db, actionIds, {
    workspaceId: row.workspace_id,
    issueId,
    depth,
    isTold,
    at: new Date(now),
  });
  return { isTold };
}
