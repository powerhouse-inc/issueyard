/** What a chat shows for a piece of news: what happened, and to what. */
import type { Label, News, Person, Status } from "./news.js";
import { oneLine, plainStart, type Dialect } from "./text.js";

const MAX_TITLE = 200;
const MAX_WORD = 60;
const MAX_PEOPLE = 5;
const MAX_COMMENTS = 3;
const MAX_EXCERPT = 240;
const MAX_DESCRIPTION = 300;
const MAX_LABELS = 5;

const PRIORITIES: Record<string, { mark: string; color: string }> = {
  URGENT: { mark: "Urgent", color: "#ff805c" },
  HIGH: { mark: "High", color: "#f97316" },
  MEDIUM: { mark: "Medium", color: "#eab308" },
  LOW: { mark: "Low", color: "#9ca3af" },
};

const word = (text: string) => oneLine(text, MAX_WORD);
const markOf = ({ name, color }: Label) => ({
  mark: word(name),
  ...(color && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color) && { color }),
});
const statusOf = (status: Status) => ({
  ...markOf(status),
  icon: status.category,
});
const priorityOf = (icon: string) =>
  PRIORITIES[icon] && { ...PRIORITIES[icon], icon };

type Mark = { mark: string; color?: string; icon?: string };
type Piece =
  | string
  | { strong: string }
  | { link: string; url: string | null }
  | Mark
  | { from: Mark };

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
function people(all: Person[], bold = true): Piece[] {
  const shown: Piece[] = all
    .slice(0, MAX_PEOPLE)
    .map((one) =>
      one.self
        ? "themselves"
        : bold
          ? { strong: word(one.name) }
          : word(one.name),
    );
  const more = all.length - shown.length;
  if (more > 0) shown.push(more === 1 ? "1 other" : `${more} others`);
  return shown.flatMap((one, i) =>
    i === 0 ? [one] : [i === shown.length - 1 ? " and " : ", ", one],
  );
}

function sentence(news: News): Piece[] {
  const { issue, status, assigned, priority, dueDate, comments } = news;
  // Without a name, the sentence is about the issue.
  const who =
    news.actor.kind === "ISSUEYARD"
      ? undefined
      : { strong: word(news.actor.name) };
  const what = {
    link: [issue.key, oneLine(issue.title, MAX_TITLE)]
      .filter(Boolean)
      .join(" "),
    url: news.deleted ? null : issue.url,
  };
  const did = (alone: Piece[], passive: Piece[]) =>
    who ? [who, ...alone] : passive;
  if (news.deleted) return did([" deleted ", what], [what, " was deleted"]);
  if (news.added) return did([" created ", what], [what, " was created"]);

  // One change is a sentence; several are listed.
  const changes: { alone: Piece[]; listed: Piece[] }[] = [];
  const change = (alone: Piece[], passive: Piece[], listed: Piece[]) =>
    changes.push({ alone: did(alone, passive), listed });
  if (status) {
    const from = status.before && { from: statusOf(status.before) };
    const after = statusOf(status.after);
    const way = [...(from?.from.mark ? [" from ", from] : []), " to ", after];
    change(
      [" moved ", what, ...way],
      [what, " was moved", ...way],
      ["status ", ...(from?.from.mark ? [from, " → "] : []), after],
    );
  }
  if (assigned) {
    const names = people(assigned);
    change(
      [" assigned ", what, " to ", ...names],
      [what, " was assigned to ", ...names],
      ["assigned to ", ...names],
    );
  }
  if (priority) {
    const after = priorityOf(priority.after);
    if (after)
      change(
        [" set the priority of ", what, " to ", after],
        ["The priority of ", what, " was set to ", after],
        ["priority ", after],
      );
    else
      change(
        [" removed the priority of ", what],
        ["The priority of ", what, " was removed"],
        ["no priority"],
      );
  }
  if (dueDate) {
    const after = dueDate.after && { strong: word(day(dueDate.after)) };
    if (after)
      change(
        [" set the due date of ", what, " to ", after],
        ["The due date of ", what, " was set to ", after],
        ["due ", after],
      );
    else
      change(
        [" removed the due date of ", what],
        ["The due date of ", what, " was removed"],
        ["no due date"],
      );
  }
  if (news.archived)
    change([" archived ", what], [what, " was archived"], ["archived"]);
  if (comments) {
    const internal = comments.every((one) => one.internal);
    const verb =
      comments.length > 1
        ? ` wrote ${comments.length} ${internal ? "internal " : ""}comments on `
        : internal
          ? " wrote an internal comment on "
          : " commented on ";
    change(
      [verb, what],
      [
        comments.length > 1
          ? `${comments.length} new ${internal ? "internal " : ""}comments on `
          : internal
            ? "New internal comment on "
            : "New comment on ",
        what,
      ],
      [internal ? "commented internally" : "commented"],
    );
  }
  return changes.length === 1
    ? changes[0].alone
    : [
        ...did([" updated ", what], [what, " was updated"]),
        ": ",
        ...changes.flatMap(({ listed }, i) => (i ? [", ", ...listed] : listed)),
      ];
}

function render(line: Piece[], to: Dialect) {
  return line
    .map((one) => {
      if (typeof one === "string") return to.words(one);
      if ("link" in one) return to.link(one.link, one.url);
      if ("from" in one) return to.words(one.from.mark);
      return to.strong("strong" in one ? one.strong : one.mark);
    })
    .join("");
}

function cardOf(news: News, sentence: Piece[]) {
  const { issue } = news;
  const url =
    !news.deleted && issue.url && issue.url.length <= 2000 ? issue.url : null;
  const line: Piece[] = [];
  for (const piece of sentence) {
    if (typeof piece === "string" && typeof line.at(-1) === "string")
      line[line.length - 1] += piece;
    else if (typeof piece === "string") line.push(piece);
    else if ("from" in piece) line.push(piece.from);
    else if ("link" in piece) {
      const link = oneLine(piece.link, 200);
      line.push(url ? { link, url } : { strong: link });
    } else line.push(piece);
  }
  if (news.deleted) return { line };

  const facts: { name: string; value: Piece[] }[] = [];
  const priority = priorityOf(issue.priority);
  if (issue.status)
    facts.push({ name: "Status", value: [statusOf(issue.status)] });
  if (priority) facts.push({ name: "Priority", value: [priority] });
  const project = word(news.project.name);
  if (project) facts.push({ name: "Project", value: [project] });
  if (issue.assignees.length)
    facts.push({
      name: "Assigned to",
      value: [
        oneLine(
          issue.assignees
            .slice(0, MAX_PEOPLE)
            .map((one) => word(one.name))
            .join(", "),
          200,
        ),
      ],
    });
  if (issue.dueDate)
    facts.push({ name: "Due", value: [word(day(issue.dueDate))] });
  if (news.cardLabels?.length)
    facts.push({
      name: "Labels",
      value: news.cardLabels.slice(0, MAX_LABELS).map(markOf),
    });
  if (issue.commentCount > 0)
    facts.push({ name: "Comments", value: [String(issue.commentCount)] });

  const quotes = (news.comments ?? [])
    .slice(0, MAX_COMMENTS)
    .map((one) => ({
      name: one.internal ? "New internal comment" : "New comment",
      text: oneLine(one.text, MAX_EXCERPT),
    }))
    .filter((one) => one.text);
  if (news.actor.through)
    facts.push({ name: "Through", value: [oneLine(news.actor.through, 200)] });
  const description = oneLine(issue.description, MAX_DESCRIPTION);
  if (description) quotes.push({ name: "Description", text: description });
  return {
    line,
    facts,
    quotes,
    ...(url && { open: { name: "Open in Issueyard", url } }),
  };
}

export function chatMessage(
  news: News,
  to: Dialect,
  withCard = false,
  short = false,
) {
  const line = sentence(news);
  const first = render(line, to);
  const card = withCard ? cardOf(news, line) : undefined;
  if (news.deleted) return { text: first, card };
  const { issue, status, assigned, priority, dueDate, comments } = news;
  const allInternal =
    !news.added && !!comments?.length && comments.every((one) => one.internal);
  const quotes = (short ? [] : (comments ?? []))
    .slice(0, MAX_COMMENTS)
    .filter((one) => one.text)
    .map((one) =>
      to.quote(
        oneLine(
          one.internal && !allInternal ? `Internal: ${one.text}` : one.text,
          MAX_EXCERPT,
        ),
      ),
    );
  const more = short ? 0 : (comments?.length ?? 0) - MAX_COMMENTS;
  if (more > 0) quotes.push(`and ${more} more`);
  // What the issue is about, where its comments don't say what is new.
  if (
    !short &&
    (news.added || status || assigned) &&
    !comments &&
    issue.description
  )
    quotes.push(to.quote(oneLine(issue.description, MAX_DESCRIPTION)));
  // The rest of what it is now, without what the first line says already.
  const project = word(news.project.name);
  const facts = [
    `${plainStart(project)}${to.words(project)}`,
    !status && issue.status && to.words(word(issue.status.name)),
    !priority &&
      PRIORITIES[issue.priority] &&
      `${PRIORITIES[issue.priority].mark} priority`,
    !dueDate && issue.dueDate && `Due ${day(issue.dueDate)}`,
    !assigned &&
      issue.assignees.length > 0 &&
      `Assigned to ${render(people(issue.assignees, false), to)}`,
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
    news.actor.through &&
      to.words(`through ${oneLine(news.actor.through, 200)}`),
  ].filter(Boolean);
  return { text: [first, facts.join(" · "), ...quotes].join("\n"), card };
}

export const leftOutText = (count: number): string =>
  count === 1
    ? "1 more change isn't shown, because there were too many at once."
    : `${count} more changes aren't shown, because there were too many at once.`;

export const testText = (by: string, workspace: string, to: Dialect): string =>
  `This is a test from Issueyard, sent by ${to.strong(oneLine(by, MAX_WORD))}. News about ${to.strong(oneLine(workspace, MAX_WORD))} will show up here.`;
