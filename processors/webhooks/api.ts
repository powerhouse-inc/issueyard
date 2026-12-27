/**
 * What the index subgraph shows and changes of the webhooks (18 "Webhooks").
 * It has checked by then that the caller is an owner or admin of the
 * workspace; which projects they may open is checked here. No function gives
 * an address, a secret or a sealed text away.
 */
import { randomUUID } from "node:crypto";
import type { Access, WorkspaceAccess } from "../notifier/index.js";
import type { Clock, DocumentReader } from "../shared/index.js";
import { plainAddress } from "./body.js";
import {
  MAX_NAME,
  MAX_PROJECTS,
  MAX_WEBHOOKS,
  TESTS_A_MINUTE,
  webhookKey,
} from "./config.js";
import type { Courier } from "./courier.js";
import { personOf } from "./names.js";
import { checkReach, NotAllowed, type Find } from "./public-post.js";
import { mayRead, stopOf, type Stop } from "./rights.js";
import {
  EVENTS,
  type DeliveryResult,
  type WebhookEvent,
  type WebhookForm,
} from "./schema.js";
import { sealText } from "./seal.js";
import {
  deliveriesOf,
  eventsIn,
  forgetWorkspaceIn,
  idsIn,
  madeInAMinute,
  removeWebhooks,
  webhooksOf,
  type Db,
  type DeliveryRow,
  type WebhookRow,
} from "./store.js";

/** What is wrong, for the subgraph to answer with. */
export type Refusal =
  | "INVALID_INPUT"
  | "LIMIT_EXCEEDED"
  | "NAME_INVALID"
  | "PROJECT_NOT_FOUND"
  | "RATE_LIMITED"
  | "WEBHOOK_ADDRESS_INVALID"
  | "WEBHOOK_ADDRESS_UNKNOWN"
  | "WEBHOOK_NOT_FOUND"
  | "WEBHOOK_NO_KEY"
  | "WEBHOOK_SECRET_INVALID";

export class WebhookRefused extends Error {
  readonly code: Refusal;
  readonly extensions: Record<string, unknown>;
  constructor(
    code: Refusal,
    message: string,
    extensions: Record<string, unknown> = {},
  ) {
    super(message);
    this.code = code;
    this.extensions = extensions;
  }
}

/** Left out, a field stays as it is; a new webhook needs name, address and projects. */
export type WebhookInput = {
  name?: string | null;
  address?: string | null;
  /** Empty takes it away. */
  secret?: string | null;
  form?: WebhookForm | null;
  events?: readonly WebhookEvent[] | null;
  onlyDone?: boolean | null;
  internalComments?: boolean | null;
  allProjects?: boolean | null;
  projectIds?: readonly string[] | null;
};

export type WebhookInfo = {
  id: string;
  name: string;
  host: string;
  form: WebhookForm;
  events: WebhookEvent[];
  onlyDone: boolean;
  internalComments: boolean;
  allProjects: boolean;
  /** Those the caller can open; `hiddenProjects` counts the others. */
  projectIds: string[];
  hiddenProjects: number;
  hasSecret: boolean;
  paused: boolean;
  stopped: Stop | null;
  madeBy: string;
  createdAt: Date;
  lastAt: Date | null;
  lastResult: DeliveryResult | null;
};

export type DeliveryInfo = {
  id: string;
  at: Date;
  event: string;
  issueId: string | null;
  issueKey: string | null;
  result: DeliveryResult;
  status: number | null;
  reason: string | null;
  tries: number;
  nextAt: Date | null;
};

export type Webhooks = {
  db: Db;
  access: Access;
  courier: Courier;
  clock: Clock;
  read: DocumentReader;
  owned: (workspaceId: string) => Promise<WorkspaceAccess | undefined>;
  named: () => ReadonlySet<string>;
  find?: Find;
};

let started: Webhooks | undefined;

/** Called by the factory with what it opened. */
export function startWebhooks(next: Webhooks): void {
  started?.courier.stop();
  started = next;
  next.courier.start();
}

export function stopWebhooks(): void {
  started?.courier.stop();
  started = undefined;
}

export const startedWebhooks = () => started;

export function webhooks(): Webhooks {
  if (!started) throw new Error("The webhooks have not started.");
  return started;
}

/** The tables, for what comes in. */
export const webhookDb = (): Db => webhooks().db;

const date = (value: Date | null) => value && new Date(value);

// ---- Reading ----

export async function workspaceOf(id: string): Promise<WorkspaceAccess> {
  const workspace = await webhooks().owned(id);
  if (!workspace)
    throw new WebhookRefused(
      "WEBHOOK_NOT_FOUND",
      "This server keeps no webhooks for the workspace.",
    );
  return workspace;
}

async function rowOf(workspaceId: string, id: string): Promise<WebhookRow> {
  const row = (await webhooksOf(webhooks().db, workspaceId)).find(
    (one) => one.id === id,
  );
  if (!row)
    throw new WebhookRefused(
      "WEBHOOK_NOT_FOUND",
      "The workspace has no webhook with this id.",
    );
  return row;
}

async function infoOf(
  row: WebhookRow,
  workspace: WorkspaceAccess,
  caller: string,
): Promise<WebhookInfo> {
  const { access } = webhooks();
  const all = idsIn(row);
  const open: string[] = [];
  for (const id of all)
    if (await mayRead(caller, id, workspace, access)) open.push(id);
  return {
    id: row.id,
    name: row.name,
    host: row.host,
    form: row.form,
    events: eventsIn(row),
    onlyDone: row.only_done,
    internalComments: row.internal_comments,
    allProjects: row.all_projects,
    projectIds: open,
    hiddenProjects: all.length - open.length,
    hasSecret: row.secret_sealed !== null,
    paused: row.paused,
    stopped: await stopOf(row, workspace, access),
    madeBy: row.made_by,
    createdAt: new Date(row.created_at),
    lastAt: date(row.last_at),
    lastResult: row.last_result,
  };
}

/** Whether this server can keep an address safe at all. */
export const canKeepAddresses = (): boolean => webhookKey() !== undefined;

export async function listWebhooks(
  workspaceId: string,
  caller: string,
): Promise<WebhookInfo[]> {
  const workspace = await workspaceOf(workspaceId);
  const rows = await webhooksOf(webhooks().db, workspaceId);
  return Promise.all(rows.map((row) => infoOf(row, workspace, caller)));
}

async function deliveryInfoOf(
  row: DeliveryRow,
  workspace: WorkspaceAccess,
  caller: string,
): Promise<DeliveryInfo> {
  const { access } = webhooks();
  let open = true;
  for (const id of idsIn(row))
    open &&= await mayRead(caller, id, workspace, access);
  return {
    id: row.id,
    at: new Date(row.at),
    event: row.event,
    issueId: open ? row.issue_id : null,
    issueKey: open ? row.issue_key : null,
    result: row.result,
    status: row.status,
    reason: row.reason,
    tries: row.tries,
    nextAt: row.result === "WAITING" ? date(row.next_at) : null,
  };
}

/** The last deliveries, the newest first. */
export async function listDeliveries(
  workspaceId: string,
  id: string,
  caller: string,
): Promise<DeliveryInfo[]> {
  const workspace = await workspaceOf(workspaceId);
  const { db, clock } = webhooks();
  await rowOf(workspaceId, id);
  const rows = await deliveriesOf(db, id, clock.nowMs());
  return Promise.all(rows.map((row) => deliveryInfoOf(row, workspace, caller)));
}

// ---- Changing ----

export const invalid = (argument: string, message: string) =>
  new WebhookRefused("INVALID_INPUT", message, { argument });

export function checkedName(given: string, most = MAX_NAME): string {
  const name = given.replace(/\s+/g, " ").trim();
  if (!name || Array.from(name).length > most)
    throw new WebhookRefused(
      "NAME_INVALID",
      `A webhook's name has 1 to ${most} characters.`,
    );
  return name;
}

/** Sealed and with its host; what is refused is never repeated. */
async function checkedAddress(given: string) {
  const { named, find } = webhooks();
  const text = given.trim();
  const bad = () =>
    new WebhookRefused(
      "WEBHOOK_ADDRESS_INVALID",
      "The address has to begin with https:// and be open to the internet.",
    );
  if (!text || text.length > 2000 || !URL.canParse(text)) throw bad();
  const url = new URL(text);
  url.hash = "";
  plainAddress(url);
  try {
    await checkReach(url, named(), find);
  } catch (error) {
    if (error instanceof NotAllowed) throw bad();
    throw new WebhookRefused(
      "WEBHOOK_ADDRESS_UNKNOWN",
      "The address can't be found.",
    );
  }
  const key = webhookKey();
  if (!key)
    throw new WebhookRefused(
      "WEBHOOK_NO_KEY",
      "This server has no key to encrypt addresses with. Set ISSUEYARD_TOKEN_KEY or PH_WORKFLOWS_SECRETS_MASTER_KEY.",
    );
  return { address_sealed: sealText(url.href, key), host: url.host };
}

export function checkedSecret(given: string): string | null {
  if (given === "") return null;
  if (given.length < 8 || given.length > 256)
    throw new WebhookRefused(
      "WEBHOOK_SECRET_INVALID",
      "The secret has 8 to 256 characters.",
    );
  const key = webhookKey();
  if (!key)
    throw new WebhookRefused(
      "WEBHOOK_NO_KEY",
      "This server has no key to encrypt secrets with. Set ISSUEYARD_TOKEN_KEY or PH_WORKFLOWS_SECRETS_MASTER_KEY.",
    );
  return sealText(given, key);
}

function checkedEvents(given: readonly WebhookEvent[]): WebhookEvent[] {
  const events = EVENTS.filter((one) => given.includes(one));
  if (events.length === 0)
    throw invalid("events", "A webhook needs at least one event.");
  return events;
}

/**
 * The projects by name that the caller picked, all of which they can open.
 * Those picked before by somebody else, which they can't, are let go.
 */
async function checkedProjects(
  given: readonly string[],
  held: readonly string[],
  workspace: WorkspaceAccess,
  caller: string,
): Promise<string[]> {
  const ids = [...new Set(given)];
  if (ids.length > MAX_PROJECTS)
    throw new WebhookRefused("LIMIT_EXCEEDED", "Too many projects.", {
      argument: "projectIds",
      limit: MAX_PROJECTS,
    });
  const open: string[] = [];
  for (const id of ids)
    if (await mayRead(caller, id, workspace, webhooks().access)) open.push(id);
    else if (!held.includes(id))
      throw new WebhookRefused(
        "PROJECT_NOT_FOUND",
        "No project with this id, or you can't open it.",
      );
  if (open.length === 0)
    throw invalid("projectIds", "Pick at least one project.");
  return open;
}

export async function createWebhook(
  workspaceId: string,
  input: WebhookInput,
  caller: string,
): Promise<WebhookInfo> {
  const { db, clock } = webhooks();
  const workspace = await workspaceOf(workspaceId);
  const tooMany = () =>
    new WebhookRefused(
      "LIMIT_EXCEEDED",
      `A workspace has at most ${MAX_WEBHOOKS} webhooks.`,
      { argument: "webhooks", limit: MAX_WEBHOOKS },
    );
  if ((await webhooksOf(db, workspaceId)).length >= MAX_WEBHOOKS)
    throw tooMany();
  const name = checkedName(input.name ?? "");
  const form = input.form ?? "CHAT";
  const allProjects = input.allProjects ?? !input.projectIds;
  const projects = allProjects
    ? []
    : await checkedProjects(input.projectIds ?? [], [], workspace, caller);
  const events = checkedEvents(
    input.events ?? ["ISSUE_ADDED", "STATUS_CHANGED", "ASSIGNED", "COMMENTED"],
  );
  const secret = form === "JSON" ? checkedSecret(input.secret ?? "") : null;
  const now = clock.now();
  const row: WebhookRow = {
    id: randomUUID(),
    workspace_id: workspaceId,
    name,
    ...(await checkedAddress(input.address ?? "")),
    secret_sealed: secret,
    form,
    events: JSON.stringify(events),
    only_done: input.onlyDone ?? false,
    internal_comments: input.internalComments ?? false,
    all_projects: allProjects,
    project_ids: JSON.stringify(projects),
    paused: false,
    made_by: caller,
    created_at: now,
    active_since: now,
    last_at: null,
    last_result: null,
    left_out: 0,
    left_out_at: null,
  };
  await db.insertInto("webhooks").values(row).execute();
  // Two that were made at the same moment both saw room for one.
  const place = (await webhooksOf(db, workspaceId)).findIndex(
    (one) => one.id === row.id,
  );
  if (place >= MAX_WEBHOOKS) {
    await removeWebhooks(db, [row.id]);
    throw tooMany();
  }
  return infoOf(row, workspace, caller);
}

/**
 * Changes a webhook, which from then on works for the caller: it sends what
 * they can open, whoever made it. Without any field, they only take it over.
 */
export async function updateWebhook(
  workspaceId: string,
  id: string,
  input: WebhookInput,
  caller: string,
): Promise<WebhookInfo> {
  const { db, access, clock } = webhooks();
  const workspace = await workspaceOf(workspaceId);
  const row = await rowOf(workspaceId, id);
  const held = idsIn(row);
  const form = input.form ?? row.form;
  const allProjects =
    input.allProjects ?? (input.projectIds ? false : row.all_projects);
  const projects = allProjects
    ? []
    : await checkedProjects(input.projectIds ?? held, held, workspace, caller);
  const wasStopped = await stopOf(row, workspace, access);
  const change = {
    ...(input.name != null && { name: checkedName(input.name) }),
    form,
    ...(input.events && {
      events: JSON.stringify(checkedEvents(input.events)),
    }),
    ...(input.onlyDone != null && { only_done: input.onlyDone }),
    ...(input.internalComments != null && {
      internal_comments: input.internalComments,
    }),
    all_projects: allProjects,
    project_ids: JSON.stringify(projects),
    ...(form === "CHAT"
      ? { secret_sealed: null }
      : input.secret != null && { secret_sealed: checkedSecret(input.secret) }),
    ...(input.address != null && (await checkedAddress(input.address))),
    made_by: caller,
    // What happened while it stood still isn't told later.
    ...(wasStopped && { active_since: clock.now() }),
  };
  const changed = await db
    .updateTable("webhooks")
    .set(change)
    .where("id", "=", row.id)
    .returningAll()
    .executeTakeFirst();
  return infoOf(changed ?? (await rowOf(workspaceId, id)), workspace, caller);
}

export async function pauseWebhook(
  workspaceId: string,
  id: string,
  paused: boolean,
  caller: string,
): Promise<WebhookInfo> {
  const { db, clock } = webhooks();
  const workspace = await workspaceOf(workspaceId);
  const row = await rowOf(workspaceId, id);
  if (row.paused !== paused)
    await db
      .updateTable("webhooks")
      .set({
        paused,
        left_out: 0,
        left_out_at: null,
        ...(!paused && { active_since: clock.now() }),
      })
      .where("id", "=", row.id)
      .execute();
  return infoOf({ ...row, paused }, workspace, caller);
}

export async function testWebhook(
  workspaceId: string,
  id: string,
  caller: string,
): Promise<DeliveryInfo> {
  const { db, courier, clock, read } = webhooks();
  const workspace = await workspaceOf(workspaceId);
  const row = await rowOf(workspaceId, id);
  const tests = await madeInAMinute(db, id, clock.nowMs(), "test");
  if (tests >= TESTS_A_MINUTE)
    throw new WebhookRefused("RATE_LIMITED", "Too many tests in a minute.", {
      retryAfter: 60,
    });
  if (!canKeepAddresses())
    throw new WebhookRefused(
      "WEBHOOK_NO_KEY",
      "This server has no key to read the address with.",
    );
  const itself = (await read(workspaceId))?.state.global as
    | { name?: string; slug?: string }
    | undefined;
  const sent = await courier.test(row, personOf(caller, workspace).name, {
    id: workspaceId,
    name: itself?.name ?? "",
    slug: itself?.slug ?? "",
  });
  return deliveryInfoOf(sent, workspace, caller);
}

export async function removeWebhook(
  workspaceId: string,
  id: string,
): Promise<boolean> {
  await workspaceOf(workspaceId);
  const row = await rowOf(workspaceId, id);
  await removeWebhooks(webhooks().db, [row.id]);
  return true;
}

/** A workspace that was deleted, or moved to another server, takes its webhooks along into nothing. */
export async function forgetWebhooks(workspaceId: string): Promise<void> {
  if (started) await forgetWorkspaceIn(started.db, workspaceId);
}
