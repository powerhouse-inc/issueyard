/** A piece of news with every name looked up, as the messages are written from it. */

export type Person = {
  name: string;
  handle: string | null;
  /** The one who did it assigned themselves. */
  self?: boolean;
};
export type Label = { name: string; color?: string };
export type Status = Label & { category: string };
export type Told<T> = { before?: T; after: T };

export type News = {
  at: string;
  workspace: { id: string; name: string; slug: string };
  project: { id: string; key: string; name: string };
  issue: {
    id: string;
    key: string | null;
    title: string;
    status: Status | null;
    priority: string;
    dueDate: string | null;
    assignees: Person[];
    labels: string[];
    /** The beginning of its description, without the Markdown. */
    description: string;
    /** Those that everybody may read. */
    commentCount: number;
    url: string | null;
  };
  cardLabels?: Label[];
  actor: {
    /** `ISSUEYARD` where nobody knows who it was. */
    kind: "PERSON" | "AGENT" | "GITHUB" | "WEBHOOK" | "ISSUEYARD";
    name: string;
    handle: string | null;
    /** The bot, agent or automatic step that did it for them. */
    through?: string;
  };
  added?: true;
  status?: Told<Status>;
  assigned?: Person[];
  priority?: Told<string>;
  dueDate?: Told<string | null>;
  comments?: { id: string; internal: boolean; text: string }[];
  archived?: true;
  deleted?: true;
};

/** The names of the events in a JSON body and in the list of deliveries. */
export const EVENT_NAMES = [
  "issue.added",
  "issue.status_changed",
  "issue.assigned",
  "issue.commented",
  "issue.priority_changed",
  "issue.due_date_changed",
  "issue.archived",
  "issue.deleted",
] as const;
export type EventName = (typeof EVENT_NAMES)[number] | "left_out" | "test";

/** What happened, the most telling first. */
export function eventsOf(news: News): EventName[] {
  const happened: [EventName, unknown][] = [
    ["issue.deleted", news.deleted],
    ["issue.added", news.added],
    ["issue.archived", news.archived],
    ["issue.status_changed", news.status],
    ["issue.assigned", news.assigned],
    ["issue.commented", news.comments],
    ["issue.priority_changed", news.priority],
    ["issue.due_date_changed", news.dueDate],
  ];
  return happened.filter(([, is]) => is !== undefined).map(([name]) => name);
}
