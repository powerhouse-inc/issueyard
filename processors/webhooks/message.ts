/** What a chat shows for a piece of news: what happened, and to what. */
import type { News, Person } from "./news.js";
import { oneLine, plainStart, type Dialect } from "./text.js";

const MAX_TITLE = 200;
const MAX_WORD = 60;
const MAX_PEOPLE = 5;
const MAX_COMMENTS = 3;
const MAX_EXCERPT = 240;
const MAX_DESCRIPTION = 300;
const MAX_LABELS = 5;

const PRIORITIES: Record<string, string> = {
  URGENT: "Urgent",
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low",
};

const day = (date: string) => {
  const at = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(at.getTime())
    ? date
    : at.toLocaleDateString("en-US", {
        timeZone: "UTC",
        year: "numeric",
        month: "short",
        day: "numeric",
      });
};

/** "Ann, Bob and 2 others" */
function listed(names: string[]): string {
  const shown = names.slice(0, MAX_PEOPLE);
  const more = names.length - shown.length;
  if (more > 0) shown.push(more === 1 ? "1 other" : `${more} others`);
  const last = shown.pop() ?? "";
  return shown.length > 0 ? `${shown.join(", ")} and ${last}` : last;
}

export function chatText(news: News, to: Dialect): string {
  const { issue, status, assigned, priority, dueDate, comments } = news;
  const word = (text: string) => oneLine(text, MAX_WORD);
  const strong = (text: string) => to.strong(word(text));
  const people = (all: Person[], written: (name: string) => string) =>
    listed(
      all.map((one) => (one.self ? "themselves" : written(word(one.name)))),
    );
  const who = strong(news.actor.name);
  const what = to.link(
    [issue.key, oneLine(issue.title, MAX_TITLE)].filter(Boolean).join(" "),
    news.deleted ? null : issue.url,
  );
  if (news.deleted) return `${what} was deleted`;

  const quotes = (comments ?? [])
    .slice(0, MAX_COMMENTS)
    .filter((one) => one.text)
    .map((one) => to.quote(oneLine(one.text, MAX_EXCERPT)));
  const more = (comments?.length ?? 0) - MAX_COMMENTS;
  if (more > 0) quotes.push(`and ${more} more`);
  // What the issue is about, where its comments don't say what is new.
  if ((news.added || status || assigned) && !comments && issue.description)
    quotes.push(to.quote(oneLine(issue.description, MAX_DESCRIPTION)));
  // The rest of what it is now, without what the first line says already.
  const project = word(news.project.name);
  const facts = [
    `${plainStart(project)}${to.words(project)}`,
    !status && issue.status && to.words(word(issue.status.name)),
    !priority &&
      PRIORITIES[issue.priority] &&
      `${PRIORITIES[issue.priority]} priority`,
    !dueDate && issue.dueDate && `Due ${day(issue.dueDate)}`,
    !assigned &&
      issue.assignees.length > 0 &&
      `Assigned to ${people(issue.assignees, to.words)}`,
    issue.labels.length > 0 &&
      `Labels: ${issue.labels
        .slice(0, MAX_LABELS)
        .map((name) => to.words(word(name)))
        .join(", ")}`,
    !comments &&
      issue.commentCount > 0 &&
      (issue.commentCount === 1
        ? "1 comment"
        : `${issue.commentCount} comments`),
  ].filter(Boolean);
  const lines = (first: string) =>
    [first, facts.join(" · "), ...quotes].join("\n");

  if (news.added) return lines(`${who} added ${what}`);

  // One change is a sentence; several are listed.
  const changes: { alone: string; listed: string }[] = [];
  if (status) {
    const from = status.before && to.words(word(status.before.name));
    const after = strong(status.after.name);
    changes.push({
      alone: `moved ${what}${from ? ` from ${from}` : ""} to ${after}`,
      listed: `status ${from ? `${from} → ` : ""}${after}`,
    });
  }
  if (assigned)
    changes.push({
      alone: `assigned ${what} to ${people(assigned, to.strong)}`,
      listed: `assigned to ${people(assigned, to.strong)}`,
    });
  if (priority) {
    const name = PRIORITIES[priority.after];
    changes.push(
      name
        ? {
            alone: `set the priority of ${what} to ${strong(name)}`,
            listed: `priority ${strong(name)}`,
          }
        : { alone: `removed the priority of ${what}`, listed: "no priority" },
    );
  }
  if (dueDate)
    changes.push(
      dueDate.after
        ? {
            alone: `set the due date of ${what} to ${strong(day(dueDate.after))}`,
            listed: `due ${strong(day(dueDate.after))}`,
          }
        : { alone: `removed the due date of ${what}`, listed: "no due date" },
    );
  if (news.archived)
    changes.push({ alone: `archived ${what}`, listed: "archived" });
  if (comments) {
    const [first] = comments;
    const internal = comments.every((one) => one.internal);
    changes.push({
      alone:
        comments.length > 1
          ? `wrote ${comments.length} ${internal ? "internal " : ""}comments on ${what}`
          : first.internal
            ? `wrote an internal comment on ${what}`
            : `commented on ${what}`,
      listed: internal ? "commented internally" : "commented",
    });
  }
  return lines(
    changes.length === 1
      ? `${who} ${changes[0].alone}`
      : `${who} updated ${what}: ${changes.map((one) => one.listed).join(", ")}`,
  );
}

export const leftOutText = (count: number): string =>
  count === 1
    ? "1 more change isn't shown, because there were too many at once."
    : `${count} more changes aren't shown, because there were too many at once.`;

export const testText = (by: string, workspace: string, to: Dialect): string =>
  `This is a test from Issueyard, sent by ${to.strong(oneLine(by, MAX_WORD))}. News about ${to.strong(oneLine(workspace, MAX_WORD))} will show up here.`;
