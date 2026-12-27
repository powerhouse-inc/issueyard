/**
 * One person's changes to one issue within a few seconds, as they are
 * gathered: setting a status, an assignee and a priority one after the other
 * is one piece of news. Only what is different in the end counts, so a status
 * that went there and back is none.
 */
import type { WebhookEvent } from "./schema.js";

/** `from` is left out when nothing was known of the issue before. */
export type Change<T> = { from?: T; to: T };

export type Changes = {
  added?: true;
  status?: Change<string>;
  /** Members' addresses. */
  assigned?: string[];
  priority?: Change<string>;
  dueDate?: Change<string | null>;
  comments?: { id: string; internal: boolean }[];
  archived?: true;
  /** What is still known of an issue that is gone. */
  deleted?: { title: string; number: number | null };
};

/** Who made the changes, before names are looked up. */
export type Doer =
  | {
      kind: "PERSON";
      address: string | null;
      /** How, when the bot of a chat did it for them. */
      through?: string;
    }
  | { kind: "AGENT"; id: string }
  | { kind: "GITHUB"; login: string | null }
  | { kind: "WEBHOOK"; name: string }
  | {
      kind: "ISSUEYARD";
      /** For whom, and through which bot of a chat. */
      label?: string;
    };

export const doerKey = (doer: Doer): string =>
  doer.kind === "PERSON"
    ? `person:${doer.address ?? ""}${doer.through ? `:${doer.through}` : ""}`
    : doer.kind === "AGENT"
      ? `agent:${doer.id}`
      : doer.kind === "GITHUB"
        ? `github:${doer.login?.toLowerCase() ?? ""}`
        : doer.kind === "WEBHOOK"
          ? `webhook:${doer.name}`
          : `issueyard${doer.label ? `:${doer.label}` : ""}`;

const later = <T>(
  before: Change<T> | undefined,
  next: Change<T> | undefined,
): Change<T> | undefined => {
  if (!before || !next) return next ?? before;
  return { ...before, to: next.to };
};

/** The two as one, `next` being the later. */
export function together(before: Changes, next: Changes): Changes {
  return withoutEmpty({
    added: before.added ?? next.added,
    status: later(before.status, next.status),
    assigned: [
      ...new Set([...(before.assigned ?? []), ...(next.assigned ?? [])]),
    ],
    priority: later(before.priority, next.priority),
    dueDate: later(before.dueDate, next.dueDate),
    comments: [...(before.comments ?? []), ...(next.comments ?? [])],
    archived: next.archived ?? before.archived,
    deleted: next.deleted ?? before.deleted,
  });
}

/** What is left of them when only the end counts. */
export function inTheEnd(changes: Changes): Changes {
  const real = <T>(change: Change<T> | undefined) =>
    change && "from" in change && change.from === change.to
      ? undefined
      : change;
  return withoutEmpty({
    ...changes,
    status: real(changes.status),
    priority: real(changes.priority),
    dueDate: real(changes.dueDate),
  });
}

function withoutEmpty(changes: Changes): Changes {
  return Object.fromEntries(
    Object.entries(changes).filter(
      ([, value]) =>
        value !== undefined && !(Array.isArray(value) && value.length === 0),
    ),
  );
}

export const isNothing = (changes: Changes) =>
  Object.keys(changes).length === 0;

export type Wanted = {
  events: readonly WebhookEvent[];
  onlyDone: boolean;
  internalComments: boolean;
};

/** What of them a webhook is told: only what its settings tick. */
export function wantedOf(
  changes: Changes,
  wanted: Wanted,
  isDone: (statusId: string) => boolean,
): Changes {
  const { events, onlyDone, internalComments } = wanted;
  const wants = (event: WebhookEvent) => events.includes(event);
  const removed = wants("REMOVED")
    ? { archived: changes.archived, deleted: changes.deleted }
    : {};
  // Its other changes would be news of an issue nobody can open any more.
  if (changes.deleted) return withoutEmpty(removed);
  const comments = wants("COMMENTED")
    ? changes.comments?.filter((one) => internalComments || !one.internal)
    : undefined;
  // A new issue is told with everything it has by then.
  if (changes.added && wants("ISSUE_ADDED"))
    return withoutEmpty({ added: true, comments, ...removed });
  const { status } = changes;
  return withoutEmpty({
    status:
      status && wants("STATUS_CHANGED") && (!onlyDone || isDone(status.to))
        ? status
        : undefined,
    assigned: wants("ASSIGNED") ? changes.assigned : undefined,
    ...(wants("FIELDS_CHANGED") &&
      !changes.added && {
        priority: changes.priority,
        dueDate: changes.dueDate,
      }),
    comments,
    ...removed,
  });
}
