// The inbox shows one row per issue, like a mail conversation: every item
// about it, newest first (11 "Inbox").
import type { InboxItem } from "./api.js";
import { field } from "./format.js";

export type InboxGroup = {
  key: string;
  /** Newest first; never empty. */
  items: [InboxItem, ...InboxItem[]];
};

/**
 * What an item is about: its issue, else the repository or document it names,
 * else itself. The owner pages by the same rule (processors/notifier/api.ts).
 */
const subjectOf = (item: InboxItem) =>
  item.issueId ||
  field(item.payload, "repositoryId") ||
  field(item.payload, "documentId") ||
  item.id;

/** The groups of `items`, in the order their first item comes. */
export function groupsOf(items: readonly InboxItem[]): InboxGroup[] {
  const groups = new Map<string, InboxGroup>();
  for (const item of items) {
    const key = subjectOf(item);
    const held = groups.get(key);
    if (held) held.items.push(item);
    else groups.set(key, { key, items: [item] });
  }
  return [...groups.values()];
}

export const idsOf = (group: InboxGroup) => group.items.map((item) => item.id);

export const unreadOf = (group: InboxGroup) =>
  group.items.filter((item) => !item.readAt).map((item) => item.id);

/** When a snoozed group comes back, or null while any of its items shows. */
export function wakesAt(group: InboxGroup, now: Date): Date | null {
  const times = group.items.map((item) =>
    item.snoozedUntil ? new Date(item.snoozedUntil).getTime() : 0,
  );
  const first = Math.min(...times);
  return first > now.getTime() ? new Date(first) : null;
}
