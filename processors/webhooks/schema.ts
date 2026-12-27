import type { ColumnType } from "kysely";

export type Timestamp = ColumnType<Date, Date | string, Date | string>;

/** What a webhook can be told of, as its settings hold it. */
export const EVENTS = [
  "ISSUE_ADDED",
  "STATUS_CHANGED",
  "ASSIGNED",
  "COMMENTED",
  "FIELDS_CHANGED",
  "REMOVED",
] as const;
export type WebhookEvent = (typeof EVENTS)[number];

export const FORMS = ["CHAT", "JSON"] as const;
export type WebhookForm = (typeof FORMS)[number];

export const RESULTS = ["WAITING", "SENT", "FAILED"] as const;
export type DeliveryResult = (typeof RESULTS)[number];

export interface WebhooksTable {
  id: string;
  workspace_id: string;
  name: string;
  address_sealed: string;
  /** All that is ever shown of the address. */
  host: string;
  secret_sealed: string | null;
  form: WebhookForm;
  /** JSON, like `project_ids`: a list means the same to every database driver as text. */
  events: string;
  only_done: boolean;
  internal_comments: boolean;
  /** Every project that isn't restricted; `project_ids` is empty then. */
  all_projects: boolean;
  project_ids: string;
  paused: boolean;
  /** The owner or admin it works for: it sends only what they could read. */
  made_by: string;
  created_at: Timestamp;
  /** It is told of nothing that happened before this. */
  active_since: Timestamp;
  last_at: Timestamp | null;
  last_result: DeliveryResult | null;
  /** Changes over the limit that no message has mentioned yet. */
  left_out: number;
  left_out_at: Timestamp | null;
}

/** What the webhooks last saw of an issue, to tell what an operation changed. */
export interface WebhookIssuesTable {
  issue_id: string;
  workspace_id: string;
  project_id: string;
  number: number | null;
  title: string;
  status_id: string;
  assignees: string;
  priority: string;
  due_date: string | null;
  /** The index of the newest operation folded in; an older one is a redelivery. */
  head_index: number;
}

/** Comments already told, for operations that come again under another index. */
export interface WebhookCommentsTable {
  comment_id: string;
  at: Timestamp;
}

/** One person's changes to one issue, while they may still go on. */
export interface WebhookChangesTable {
  id: string;
  issue_id: string;
  workspace_id: string;
  /** JSON: a `Doer`. */
  doer: string;
  /** JSON: `Changes`. */
  changes: string;
  /** JSON: every project the issue was in meanwhile. */
  project_ids: string;
  first_at: Timestamp;
  due_at: Timestamp;
  /** Goes up with each change, so what was read can't be taken after it changed. */
  version: number;
}

export interface WebhookDeliveriesTable {
  /** What the receiver gets as `x-issueyard-delivery`, the same with each try. */
  id: string;
  webhook_id: string;
  at: Timestamp;
  /** Of two at the same time, the one that was written first is smaller. */
  position: number;
  event: string;
  issue_id: string | null;
  issue_key: string | null;
  project_ids: string;
  result: DeliveryResult;
  status: number | null;
  reason: string | null;
  tries: number;
  /** While it waits: when it is due, or when its sender must have given up. */
  next_at: Timestamp | null;
  /** While it waits: what is sent. */
  body_sealed: string | null;
}

/** What became of something that came in. */
export const ARRIVALS = [
  "ADDED",
  "COMMENTED",
  "SOLVED",
  "REOPENED",
  /** The issue was there already, and nothing about it was new. */
  "THERE",
  /** Solved, but nothing was open under this id. */
  "NOTHING",
  "REFUSED",
] as const;
export type Arrival = (typeof ARRIVALS)[number];

/** Webhooks that others post to, each for one project (11 "Coming in"). */
export interface WebhookIncomingTable {
  id: string;
  workspace_id: string;
  project_id: string;
  name: string;
  /** SHA-256 of the secret end of its address, which is kept nowhere. */
  token_hash: string;
  /** What deliveries have to be signed with, if they have to. */
  secret_sealed: string | null;
  /** What a new issue starts with; null for the project's own choice. */
  status_id: string | null;
  priority: string;
  label_ids: string;
  assignee: string | null;
  paused: boolean;
  /** The owner or admin who answers for it. */
  made_by: string;
  created_at: Timestamp;
  last_at: Timestamp | null;
  last_result: Arrival | null;
  /** How often it wrote again soon after its last time, and when that was. */
  in_a_row: number;
  wrote_at: Timestamp | null;
}

/**
 * What a sender calls a thing, and the issue it became. Whoever writes the
 * row first says which issue that is going to be: its id is made of
 * `change_id` and `made_at`, so a repeat can only find the same one.
 */
export interface WebhookRefsTable {
  webhook_id: string;
  /** SHA-256 of the sender's id. */
  ref: string;
  change_id: string;
  made_at: string;
  issue_id: string | null;
  /** The last comment from there: SHA-256, its change and its time. */
  said: string | null;
  said_change_id: string | null;
  said_at: string | null;
}

/** Actions the Switchboard signed for an incoming webhook, for a day. */
export interface WebhookDoingsTable {
  action_id: string;
  workspace_id: string;
  issue_id: string;
  /** How many issues of webhooks led to this one, each naming the one before. */
  depth: number;
  /** False when telling other services of it would go round in circles. */
  is_told: boolean;
  at: Timestamp;
}

export interface WebhookArrivalsTable {
  id: string;
  webhook_id: string;
  project_id: string;
  at: Timestamp;
  position: number;
  result: Arrival;
  reason: string | null;
  issue_id: string | null;
  /** Refusals that are alike within a minute are one row. */
  count: number;
}

export interface DB {
  webhook_incoming: WebhookIncomingTable;
  webhook_refs: WebhookRefsTable;
  webhook_doings: WebhookDoingsTable;
  webhook_arrivals: WebhookArrivalsTable;
  webhooks: WebhooksTable;
  webhook_issues: WebhookIssuesTable;
  webhook_comments: WebhookCommentsTable;
  webhook_changes: WebhookChangesTable;
  webhook_deliveries: WebhookDeliveriesTable;
}
