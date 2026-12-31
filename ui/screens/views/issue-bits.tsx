// Small pieces a card and a row share: key, labels, avatars and meta pills
// (12 §5.1 "Card anatomy").
import {
  Calendar,
  CalendarClock,
  GitPullRequest,
  Hourglass,
} from "lucide-react";
import { SessionsMark } from "../../components/agent-mark.js";
import { GitHubMark } from "../../components/github-mark.js";
import { PersonPicture } from "../../components/person-picture.js";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PriorityIcon, StatusIcon } from "./marks.js";
import type { IssueRow } from "../../lib/index-api.js";
import { cn } from "../../lib/utils.js";
import {
  formatLongDate,
  formatNearDate,
  formatRelative,
  t,
} from "../../strings/index.js";
import { resolveDay } from "./model/filters.js";
import {
  memberName,
  projectById,
  issueKey,
  rowSessions,
  type ViewsWorkspace,
} from "./model/workspace.js";

export function Pill(props: {
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={props.title}
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded-sm bg-muted px-1.5 text-xs whitespace-nowrap text-muted-foreground [&_svg]:size-2.5",
        props.className,
      )}
    >
      {props.children}
    </span>
  );
}

export function IssueStatusIcon(props: {
  row: IssueRow;
  data: ViewsWorkspace;
}) {
  const status = projectById(props.data, props.row.projectId)?.statuses.find(
    (s) => s.id === props.row.statusId,
  );
  return (
    <StatusIcon
      category={props.row.statusCategory}
      color={status?.color ?? "var(--muted-foreground)"}
    />
  );
}

export function KeyWithAncestors(props: {
  row: IssueRow;
  data: ViewsWorkspace;
}) {
  const { row, data } = props;
  const provisional = !row.key;
  return (
    <span
      data-issue-key={issueKey(row, data)}
      className={cn("truncate text-xs tabular-nums text-muted-foreground")}
      title={provisional ? t("views.card.provisional") : undefined}
    >
      {row.parentChain.map((ancestor) => `${ancestor.key ?? "·"} › `).join("")}
      {issueKey(row, data)}
    </span>
  );
}

/** The agents working on, last seen on or finished with the issue (05 "Agent sessions"). */
export function RowAgentMark(props: { row: IssueRow; data: ViewsWorkspace }) {
  const { data } = props;
  const { statusCategory } = props.row;
  return (
    <SessionsMark
      sessions={rowSessions(data, props.row)}
      label={(id) => data.agentLabels?.get(id) ?? null}
      closed={statusCategory === "COMPLETED" || statusCategory === "CANCELED"}
    />
  );
}

export function SourceMark(props: { row: IssueRow }) {
  if (props.row.source !== "GITHUB") return null;
  return (
    <GitHubMark
      label={t("views.card.github")}
      className="size-3.5 shrink-0 text-muted-foreground"
    />
  );
}

/** Nothing without a priority: empty bars on every card say nothing. */
export function PriorityMark(props: { row: IssueRow }) {
  if (props.row.priority === "NONE") return null;
  return (
    <span title={t(`priority.${props.row.priority}`)} className="inline-flex">
      <PriorityIcon priority={props.row.priority} />
    </span>
  );
}

export function rowLabels(row: IssueRow, data: ViewsWorkspace) {
  const project = projectById(data, row.projectId);
  return row.labelIds.flatMap((id) => {
    const label = project?.labels.find((l) => l.id === id);
    return label ? [label] : [];
  });
}

export function LabelPill(props: {
  label: { name: string; color: string };
  className?: string;
}) {
  return (
    <Pill title={props.label.name} className={props.className}>
      <span
        aria-hidden
        className="iy-label-dot size-1.5 shrink-0 rounded-full"
        style={{ background: props.label.color }}
      />
      <span className="truncate">{props.label.name}</span>
    </Pill>
  );
}

export function LabelPills(props: { row: IssueRow; data: ViewsWorkspace }) {
  return (
    <>
      {rowLabels(props.row, props.data).map((label) => (
        <LabelPill key={label.id} label={label} />
      ))}
    </>
  );
}

const PILL_GAP = 4;

/**
 * How many chips of `widths` fit in `available` pixels, keeping room for a
 * `more`-wide "+N" chip when some don't. At least one, which then truncates.
 */
export function chipsThatFit(
  widths: readonly number[],
  more: number,
  available: number,
): number {
  const all =
    widths.reduce((sum, w) => sum + w, 0) +
    PILL_GAP * Math.max(widths.length - 1, 0);
  if (all <= available) return widths.length;
  let used = more;
  let count = 0;
  for (const width of widths) {
    used += width + PILL_GAP;
    if (used > available) break;
    count++;
  }
  return Math.max(count, Math.min(widths.length, 1));
}

/**
 * How many chips fitted for the same labels in the row before, in a column as
 * wide. A row that scrolls into view takes it from here: measuring it would
 * lay out the whole page in the middle of the scroll.
 */
const fitted = { available: 0, shown: new Map<string, number>() };

/**
 * The labels on one line: whole chips that fit, then "+N" naming the rest on
 * hover. An invisible copy at natural width gives the measurements.
 */
export function FittedLabelPills(props: {
  row: IssueRow;
  data: ViewsWorkspace;
}) {
  const labels = rowLabels(props.row, props.data);
  const box = useRef<HTMLSpanElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const shape = labels.map((l) => `${l.id}\u0000${l.name}`).join("\u0001");
  const [shown, setShown] = useState(
    () => fitted.shown.get(shape) ?? labels.length,
  );

  useLayoutEffect(() => {
    const outer = box.current;
    const row = ruler.current;
    if (!outer || !row) return;
    const measure = () => {
      const widths = [...row.children].map(
        (el) => el.getBoundingClientRect().width,
      );
      const more = widths.pop() ?? 0;
      const available = outer.clientWidth;
      const count = chipsThatFit(widths, more, available);
      if (available !== fitted.available) {
        fitted.available = available;
        fitted.shown.clear();
      }
      fitted.shown.set(shape, count);
      setShown(count);
    };
    const known = fitted.shown.get(shape);
    if (known === undefined || typeof ResizeObserver === "undefined") measure();
    else setShown(known);
    if (typeof ResizeObserver === "undefined") return;
    // It measures once more by itself, when the page is laid out anyway.
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    observer.observe(row);
    return () => observer.disconnect();
  }, [shape]);

  const rest = labels.slice(shown);
  return (
    <span
      ref={box}
      data-testid="label-pills"
      className="relative flex min-w-0 flex-1 gap-1 overflow-hidden"
    >
      {labels.slice(0, shown).map((label, index) => (
        <LabelPill
          key={label.id}
          label={label}
          className={index === 0 ? "min-w-0" : "shrink-0"}
        />
      ))}
      {rest.length > 0 && (
        <Pill title={rest.map((l) => l.name).join(", ")} className="shrink-0">
          +{rest.length}
        </Pill>
      )}
      <span
        ref={ruler}
        aria-hidden
        className="pointer-events-none invisible absolute flex w-max gap-1"
      >
        {labels.map((label) => (
          <LabelPill key={label.id} label={label} className="shrink-0" />
        ))}
        <Pill className="shrink-0">+{labels.length}</Pill>
      </span>
    </span>
  );
}

export function MemberAvatar(props: {
  address: string;
  data: ViewsWorkspace;
  size?: number;
}) {
  const member = props.data.members.find(
    (m) => m.address === props.address.toLowerCase(),
  );
  const name = props.address.startsWith("gh:")
    ? props.address.slice(3)
    : memberName(member, props.address);
  const size = props.size ?? 20;
  return (
    <span
      title={name}
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-secondary text-[10px] font-medium text-secondary-foreground ring-2 ring-kanban-card"
      style={{ width: size, height: size }}
    >
      <PersonPicture
        seed={props.address}
        size={size}
        picture={member?.avatarUrl}
      />
    </span>
  );
}

/** The people on an issue, as the rows name them. */
export function assigneeNames(row: IssueRow, data: ViewsWorkspace): string[] {
  return row.assignees.map(({ address, githubLogin }) =>
    address
      ? memberName(
          data.members.find((m) => m.address === address.toLowerCase()),
          address,
        )
      : (githubLogin ?? ""),
  );
}

export function Avatars(props: {
  row: IssueRow;
  data: ViewsWorkspace;
  /** Shows this many people, then "+N" naming the rest on hover. */
  max?: number;
}) {
  const people = props.row.assignees.map(
    (a) => a.address ?? `gh:${a.githubLogin}`,
  );
  if (people.length === 0) return null;
  const shown = people.slice(0, props.max);
  const rest = assigneeNames(props.row, props.data).slice(shown.length);
  return (
    <span className="flex items-center -space-x-1.5">
      {shown.map((address) => (
        <MemberAvatar key={address} address={address} data={props.data} />
      ))}
      {rest.length > 0 && (
        <span
          title={rest.join(", ")}
          className="ps-2 text-xs text-muted-foreground tabular-nums"
        >
          +{rest.length}
        </span>
      )}
    </span>
  );
}

function daysSince(iso: string, now: Date) {
  return Math.max(
    0,
    Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000),
  );
}

/** "Today", "Tomorrow", "Yesterday", else the day and month, with the year when it is far away. */
export function dayInWords(date: string, today: string): string {
  if (date === today) return t("views.date.today");
  if (date === resolveDay("today+1", today)) return t("views.date.tomorrow");
  if (date === resolveDay("today-1", today)) return t("views.date.yesterday");
  return formatNearDate(date, today);
}

const isOverdue = (date: string, today: string, icon?: "start" | "due") =>
  icon !== "start" && date < today;

/** The whole date, and that it has passed: what a pill's color and short words leave out. */
export function fullDay(date: string, today: string, icon?: "start" | "due") {
  const day = formatLongDate(date);
  return isOverdue(date, today, icon)
    ? t("views.cell.overdue", { date: day })
    : day;
}

export function DuePill(props: {
  date: string;
  today: string;
  icon?: "start" | "due";
}) {
  const overdue = isOverdue(props.date, props.today, props.icon);
  const Icon = props.icon === "start" ? Calendar : CalendarClock;
  return (
    <Pill
      className={overdue ? "bg-overdue text-destructive-text" : undefined}
      title={t("views.cell.value", {
        property: t(
          props.icon === "start"
            ? "views.property.startDate"
            : "views.property.dueDate",
        ),
        value: fullDay(props.date, props.today, props.icon),
      })}
    >
      <Icon />
      {dayInWords(props.date, props.today)}
    </Pill>
  );
}

export function StatusAgePill(props: { row: IssueRow; now: Date }) {
  if (!props.row.statusEnteredAt) return null;
  const days = daysSince(props.row.statusEnteredAt, props.now);
  // Less than a day says nothing yet.
  if (days < 1) return null;
  return (
    <Pill title={t("views.property.statusAge")}>
      <Hourglass />
      {t("views.card.days", { count: days })}
    </Pill>
  );
}

export function PullRequestPills(props: { row: IssueRow }) {
  return (
    <>
      {props.row.prStates.map((state, i) => (
        <Pill key={`${state}-${i}`}>
          <GitPullRequest />
          {state}
        </Pill>
      ))}
    </>
  );
}

export function UpdatedLine(props: { row: IssueRow; now: Date }) {
  return (
    <span data-updated className="truncate text-xs text-muted-foreground">
      {t("views.card.updated", {
        when: formatRelative(props.row.updatedAt, props.now),
      })}
    </span>
  );
}

export function SubIssueProgress(props: { row: IssueRow }) {
  if (props.row.childCount === 0) return null;
  return (
    <Pill title={t("views.property.subIssueProgress")}>
      {t("views.card.progress", {
        done: props.row.childDoneCount,
        total: props.row.childCount,
      })}
    </Pill>
  );
}
