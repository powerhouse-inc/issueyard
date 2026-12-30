import { crossesClosedLine, useGitHubStateConfirm } from "./github-state.js";
import { Issue } from "document-models/issue";
import {
  CalendarDays,
  ChevronDown,
  CircleDashed,
  GitFork,
  Hash,
  Tag,
  UserRound,
} from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { PersonPicture } from "../../components/person-picture.js";
import { PriorityIcon } from "../../components/priority-icon.js";
import { StatusIcon } from "../../components/status-icon.js";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import { at } from "../../lib/dispatch.js";
import type { Priority } from "../../lib/index-api.js";
import { isClosed, orderedStatuses, shownStatus } from "../../lib/statuses.js";
import { cn } from "../../lib/utils.js";
import type { IssueDocument } from "../../lib/workspace.js";
import { shortAddress } from "../../lib/short-address.js";
import { isAddressHandle } from "../../../document-models/shared/handles.js";
import { webhookOf } from "../../../document-models/shared/webhook-label.js";
import {
  formatDate,
  formatRelative,
  t,
  type MessageKey,
} from "../../strings/index.js";
import { DATE_SHORTCUTS, dateShortcuts, dueState } from "./dates.js";
import { Picker, issueItems, memberItems, type PickerItem } from "./picker.js";
import { LabelDot, LabelPicker } from "./label-picker.js";
import type { Operation } from "./activity.js";
import {
  becomesDone,
  openSubIssues,
  useDoneConfirm,
} from "./open-sub-issues.js";
import type { useIssueEdit } from "./scope.js";
import { keyOf, permissions, type IssueScope } from "./scope.js";
import { keyAtTop, smallestKey } from "./sort-keys.js";
import { ancestorsOf, parentCandidates } from "./tree.js";

export const PRIORITIES: Priority[] = [
  "URGENT",
  "HIGH",
  "MEDIUM",
  "LOW",
  "NONE",
];
export const PRIORITY_LABEL: Record<Priority, MessageKey> = {
  URGENT: "priority.urgent",
  HIGH: "priority.high",
  MEDIUM: "priority.medium",
  LOW: "priority.low",
  NONE: "priority.none",
};
export const ESTIMATES = [0, 0.5, 1, 2, 3, 5, 8, 13, 21];
export const ASSIGNEE_LIMIT = 10;

export type Layout = "pills" | "rows";
export type Edit = ReturnType<typeof useIssueEdit>;

/** The props every issue property control takes. */
export type PropertyProps = {
  scope: IssueScope;
  edit: Edit;
  layout: Layout;
};

/** The key of the top of a status column, among the issues this device holds (05 "Sort keys"). */
export function topKey(scope: IssueScope, statusId: string, exceptId?: string) {
  return keyAtTop(
    smallestKey(
      scope.issues
        .filter(
          (t) =>
            t.header.id !== exceptId &&
            t.state.global.projectId === scope.issue.state.global.projectId &&
            t.state.global.statusId === statusId,
        )
        .map((t) => t.state.global.sortKey),
    ),
  );
}

/**
 * The handle `createWorkspace` stores when Renown has no username: the first
 * six hex characters of the address (02, P21's stand-in, not a name).
 */
export function addressHandle(address: string) {
  return address.slice(2, 8).toLowerCase();
}

/**
 * Who an address is in this workspace (04 "Who did what"): the profile's
 * display name, else its handle, else the short address. A handle that is
 * only the address stand-in is not a name.
 */
export function personName(
  scope: Pick<IssueScope, "workspace" | "me">,
  address: string | null | undefined,
) {
  if (!address) return "";
  const member = scope.workspace.state.global.members.find(
    (m) => m.address.toLowerCase() === address.toLowerCase(),
  );
  if (member?.displayName) return member.displayName;
  if (member?.handle && !isAddressHandle(member.handle, address))
    return member.handle;
  return shortAddress(address);
}

/** A property's trigger: a pill in the panel, a value in a sidebar row. */
export const Trigger = ({
  layout,
  label,
  muted,
  readOnly,
  wrap,
  isNamed,
  isSwitch,
  className,
  children,
  ...props
}: {
  layout: Layout;
  label: string;
  muted?: boolean;
  readOnly?: boolean;
  /** In a sidebar row, grow onto more lines instead of squeezing the content. */
  wrap?: boolean;
  /** In a pill, say what the value is of: a key or a day alone doesn't. */
  isNamed?: boolean;
  /** A click changes it at once, so nothing hints at a menu. */
  isSwitch?: boolean;
  children: ReactNode;
} & React.ComponentProps<"button">) => {
  const value = useId();
  return (
    <button
      type="button"
      aria-label={label}
      aria-describedby={value}
      disabled={readOnly}
      {...props}
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 rounded-sm text-xs transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default",
        !readOnly && (layout === "pills" ? "iy-property" : "iy-property-row"),
        layout === "pills"
          ? "h-7 bg-muted px-2"
          : "w-full px-2 hover:bg-accent disabled:hover:bg-transparent",
        layout === "rows" && (wrap ? "min-h-8 py-1" : "h-8"),
        layout === "pills" && !readOnly && "hover:bg-accent",
        muted && "text-muted-foreground",
        className,
      )}
    >
      {isNamed && layout === "pills" && (
        <span className="shrink-0 text-muted-foreground">{label}</span>
      )}
      {layout === "rows" && wrap ? (
        <span
          id={value}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1"
        >
          {children}
        </span>
      ) : (
        <span id={value} className="contents">
          {children}
        </span>
      )}
      {!readOnly && !isSwitch && layout === "rows" && (
        <ChevronDown
          aria-hidden
          className="ms-auto size-3.5 shrink-0 text-muted-foreground"
        />
      )}
    </button>
  );
};

export function Row(props: {
  layout: Layout;
  label: string;
  children: ReactNode;
}) {
  if (props.layout === "pills") return <>{props.children}</>;
  return (
    <div className="flex min-h-8 items-start gap-2">
      <span className="w-24 shrink-0 text-xs leading-8 text-muted-foreground">
        {props.label}
      </span>
      <div className="min-w-0 flex-1">{props.children}</div>
    </div>
  );
}

export function StatusControl(props: {
  scope: IssueScope;
  edit: Edit;
  layout: Layout;
}) {
  const { scope, edit, layout } = props;
  const can = permissions(scope);
  const project = scope.project?.state.global;
  const status = project
    ? shownStatus(project, scope.issue.state.global.statusId)
    : undefined;
  const github = scope.issue.state.global.github;
  const { confirm, dialog } = useGitHubStateConfirm();
  const done = useDoneConfirm();
  const items: PickerItem[] = project
    ? orderedStatuses(project.statuses).map((s) => ({
        value: s.id,
        label: s.name,
        group: t(`status.category.${s.category.toLowerCase()}` as MessageKey),
        icon: <StatusIcon category={s.category} color={s.color} />,
      }))
    : [];
  return (
    <Row layout={layout} label={t("issue.property.status")}>
      <Picker
        label={t("issue.property.status")}
        items={items}
        selected={status ? [status.id] : []}
        disabled={!can.edit}
        onPick={async (statusId) => {
          if (statusId === scope.issue.state.global.statusId) return;
          const target = project?.statuses.find((s) => s.id === statusId);
          const name = target?.name ?? "";
          if (
            becomesDone(status?.category, target?.category) &&
            !(await done.confirm([
              {
                key: keyOf(scope, scope.issue),
                status: name,
                open: openSubIssues(scope.issue.header.id, scope),
              },
            ]))
          )
            return;
          if (
            github?.tracking === "TRACKED" &&
            crossesClosedLine(status?.category, target?.category) &&
            !(await confirm([
              {
                ref: `${github.owner}/${github.name}#${github.number}`,
                closes:
                  target?.category === "COMPLETED" ||
                  target?.category === "CANCELED",
              },
            ]))
          )
            return;
          void edit.edit(
            Issue.actions.setStatus({
              statusId,
              sortKey: topKey(scope, statusId, scope.issue.header.id),
              at: at(),
            }),
            { toast: t("issue.toast.status", { status: name }) },
          );
        }}
        trigger={
          <Trigger
            layout={layout}
            label={t("issue.property.status")}
            readOnly={!can.edit}
          >
            {status ? (
              <>
                <StatusIcon category={status.category} color={status.color} />
                <span className="truncate">{status.name}</span>
              </>
            ) : (
              <>
                <CircleDashed aria-hidden className="size-3.5" />
                <span>{t("issue.status.none")}</span>
              </>
            )}
          </Trigger>
        }
      />
      {done.dialog}
      {dialog}
    </Row>
  );
}

export function PriorityControl(props: {
  scope: IssueScope;
  edit: Edit;
  layout: Layout;
}) {
  const { scope, edit, layout } = props;
  const can = permissions(scope);
  const priority = scope.issue.state.global.priority;
  return (
    <Row layout={layout} label={t("issue.property.priority")}>
      <Picker
        label={t("issue.property.priority")}
        items={PRIORITIES.map((p) => ({
          value: p,
          label: t(PRIORITY_LABEL[p]),
          icon: <PriorityIcon priority={p} />,
        }))}
        selected={[priority]}
        disabled={!can.edit}
        onPick={(value) => {
          if (value === priority) return;
          void edit.edit(
            Issue.actions.setPriority({
              priority: value as Priority,
              at: at(),
            }),
            {
              toast: t("issue.toast.priority", {
                priority: t(PRIORITY_LABEL[value as Priority]),
              }),
            },
          );
        }}
        trigger={
          <Trigger
            layout={layout}
            label={t("issue.property.priority")}
            readOnly={!can.edit}
            muted={priority === "NONE"}
          >
            <PriorityIcon priority={priority} />
            <span>{t(PRIORITY_LABEL[priority])}</span>
          </Trigger>
        }
      />
    </Row>
  );
}

export function AssigneesControl(props: {
  scope: IssueScope;
  edit: Edit;
  layout: Layout;
}) {
  const { scope, edit, layout } = props;
  const can = permissions(scope);
  const assignees = scope.issue.state.global.assignees;
  const selected = assignees.flatMap((a) =>
    a.address ? [a.address.toLowerCase()] : [],
  );
  const full = assignees.length >= ASSIGNEE_LIMIT;
  const offered = scope.workspace.state.global.members.filter((m) => {
    const role = scope.roleFor(m.address);
    return role !== null && role !== "guest";
  });
  const items: PickerItem[] = memberItems(offered, scope.me).map((item) => ({
    ...item,
    disabled: full && !selected.includes(item.value),
  }));
  for (const address of selected) {
    if (!items.some((i) => i.value === address))
      items.push({ value: address, label: t("role.former") });
  }
  const names = assignees.map((a) =>
    a.address ? personName(scope, a.address) : `@${a.githubLogin}`,
  );
  return (
    <Row layout={layout} label={t("issue.property.assignees")}>
      <Picker
        label={t("issue.property.assignees")}
        multiple
        items={items}
        selected={selected}
        disabled={!can.edit}
        onPick={(address) => {
          const on = selected.includes(address);
          if (!on && full) return;
          void edit.edit(
            on
              ? Issue.actions.removeAssignee({ address, at: at() })
              : Issue.actions.addAssignee({ address, at: at() }),
          );
        }}
        footer={
          full && (
            <p className="border-t px-3 py-2 text-xs text-muted-foreground">
              {t("issue.assignee.limit", { limit: ASSIGNEE_LIMIT })}
            </p>
          )
        }
        trigger={
          <Trigger
            layout={layout}
            label={t("issue.property.assignees")}
            readOnly={!can.edit}
            muted={assignees.length === 0}
          >
            {assignees.length ? (
              <span className="flex shrink-0 -space-x-1">
                {assignees.slice(0, 3).map(({ address, githubLogin }) => (
                  <PersonPicture
                    key={address ?? githubLogin}
                    seed={address ?? `gh:${githubLogin}`}
                    size={16}
                    className="ring-1 ring-background"
                  />
                ))}
              </span>
            ) : (
              <UserRound aria-hidden className="size-3.5" />
            )}
            <span className="truncate">
              {names.length ? names.join(", ") : t("issue.assignee.none")}
            </span>
          </Trigger>
        }
      />
    </Row>
  );
}

export function LabelsControl(props: {
  scope: IssueScope;
  edit: Edit;
  layout: Layout;
}) {
  const { scope, edit, layout } = props;
  const can = permissions(scope);
  const labelIds = scope.issue.state.global.labelIds;
  const known = (scope.project?.state.global.labels ?? []).filter((l) =>
    labelIds.includes(l.id),
  );
  return (
    <Row layout={layout} label={t("issue.property.labels")}>
      <LabelPicker
        project={scope.project}
        selected={labelIds}
        disabled={!can.edit}
        canCreate={can.admin}
        onPick={(labelId) =>
          void edit.edit(
            labelIds.includes(labelId)
              ? Issue.actions.removeLabel({ labelId, at: at() })
              : Issue.actions.addLabel({ labelId, at: at() }),
          )
        }
        trigger={
          <Trigger
            layout={layout}
            label={t("issue.property.labels")}
            readOnly={!can.edit}
            muted={known.length === 0}
            wrap
          >
            {known.length === 0 ? (
              <>
                <Tag aria-hidden className="size-3.5" />
                <span>{t("issue.labels.none")}</span>
              </>
            ) : (
              known.map((label) => (
                <span
                  key={label.id}
                  title={label.name}
                  className="inline-flex max-w-full shrink-0 items-center gap-1 whitespace-nowrap"
                >
                  <LabelDot color={label.color} />
                  <span className="truncate">{label.name}</span>
                </span>
              ))
            )}
          </Trigger>
        }
      />
    </Row>
  );
}

const isEstimate = (n: number) =>
  n >= 0 && n <= 1000 && Math.round(n * 100) / 100 === n;

/** The usual points, and a field for any other (05 "Estimate"). */
export function EstimatePicker(props: {
  value: number | null;
  disabled?: boolean;
  onChange: (value: number | null) => void;
  trigger: React.ReactNode;
}) {
  const [custom, setCustom] = useState("");
  const typed = Number(custom.trim().replace(",", "."));
  const wrong = custom.trim() !== "" && !isEstimate(typed);
  return (
    <Picker
      label={t("issue.property.estimate")}
      items={[
        { value: "none", label: t("common.none") },
        ...ESTIMATES.map((e) => ({
          value: String(e),
          label: t("issue.estimate.points", { points: e }),
        })),
      ]}
      selected={[props.value == null ? "none" : String(props.value)]}
      disabled={props.disabled}
      onPick={(value) =>
        props.onChange(value === "none" ? null : Number(value))
      }
      footer={
        <form
          className="flex flex-col gap-1 border-t p-2"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (custom.trim() === "" || wrong) return;
            props.onChange(typed);
            setCustom("");
          }}
        >
          <Input
            inputMode="decimal"
            aria-label={t("issue.estimate.custom")}
            aria-invalid={wrong || undefined}
            placeholder={t("issue.estimate.custom")}
            value={custom}
            className="h-8"
            onChange={(e) => setCustom(e.target.value)}
          />
          {wrong && (
            <p role="alert" className="text-xs text-destructive-text">
              {t("issue.estimate.wrong")}
            </p>
          )}
        </form>
      }
      trigger={props.trigger}
    />
  );
}

export function EstimateControl(props: {
  scope: IssueScope;
  edit: Edit;
  layout: Layout;
}) {
  const { scope, edit, layout } = props;
  const can = permissions(scope);
  const estimate = scope.issue.state.global.estimate;
  return (
    <Row layout={layout} label={t("issue.property.estimate")}>
      <EstimatePicker
        value={estimate ?? null}
        disabled={!can.edit}
        onChange={(value) =>
          void edit.edit(
            Issue.actions.setEstimate({ estimate: value, at: at() }),
          )
        }
        trigger={
          <Trigger
            layout={layout}
            label={t("issue.property.estimate")}
            readOnly={!can.edit}
            muted={estimate == null}
          >
            <Hash aria-hidden className="size-3.5" />
            <span>
              {estimate == null
                ? t("issue.estimate.none")
                : t("issue.estimate.points", { points: estimate })}
            </span>
          </Trigger>
        }
      />
    </Row>
  );
}

/**
 * Start or due date (05 "Dates"): shortcuts and a date input. Days after the
 * due date are refused for the start, and days before the start for the
 * due, so SET_DATES never carries dates out of order.
 */
export function DateControl(props: {
  scope: IssueScope;
  edit: Edit;
  layout: Layout;
  field: "startDate" | "dueDate";
  now?: Date;
}) {
  const { scope, edit, layout, field } = props;
  const can = permissions(scope);
  const [open, setOpen] = useState(false);
  const state = scope.issue.state.global;
  const value = state[field] ?? null;
  const min = field === "dueDate" ? (state.startDate ?? undefined) : undefined;
  const max = field === "startDate" ? (state.dueDate ?? undefined) : undefined;
  const now = props.now ?? new Date();
  const label = t(
    field === "startDate"
      ? "issue.property.startDate"
      : "issue.property.dueDate",
  );
  const closed = scope.project
    ? isClosed(
        shownStatus(scope.project.state.global, state.statusId)?.category ??
          "UNSTARTED",
      )
    : false;
  const due = field === "dueDate" ? dueState(value, closed, now) : null;
  const allowed = (day: string | null) =>
    day === null || ((!min || day >= min) && (!max || day <= max));
  const set = (day: string | null) => {
    if (!allowed(day)) return;
    setOpen(false);
    void edit.edit(
      Issue.actions.setDates({
        startDate: field === "startDate" ? day : (state.startDate ?? null),
        dueDate: field === "dueDate" ? day : (state.dueDate ?? null),
        at: at(),
      }),
    );
  };
  const shortcuts = dateShortcuts(now);
  const trigger = (
    <Trigger
      layout={layout}
      label={label}
      readOnly={!can.edit}
      muted={!value}
      isNamed={!!value}
      data-due={due ?? undefined}
      className={cn(
        due === "overdue" && "bg-overdue text-destructive-text",
        due === "today" && "text-warning",
      )}
    >
      <CalendarDays aria-hidden className="size-3.5" />
      <span>{value ? formatDate(value, now) : label}</span>
    </Trigger>
  );
  if (!can.edit)
    return (
      <Row layout={layout} label={label}>
        {trigger}
      </Row>
    );
  return (
    <Row layout={layout} label={label}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        <PopoverContent align="start" className="flex w-56 flex-col gap-1 p-2">
          {DATE_SHORTCUTS.map(([key, text]) => (
            <Button
              key={key}
              variant="ghost"
              size="sm"
              className="justify-start"
              disabled={!allowed(shortcuts[key])}
              onClick={() => set(shortcuts[key])}
            >
              {t(text)}
            </Button>
          ))}
          <Input
            type="date"
            aria-label={label}
            min={min}
            max={max}
            defaultValue={value ?? ""}
            className="h-8"
            onChange={(e) => e.target.value && set(e.target.value)}
          />
          <Button
            variant="ghost"
            size="sm"
            className="justify-start"
            onClick={() => set(null)}
          >
            {t("issue.date.clear")}
          </Button>
        </PopoverContent>
      </Popover>
    </Row>
  );
}

export function ParentControl(props: {
  scope: IssueScope;
  edit: Edit;
  layout: Layout;
}) {
  const { scope, edit, layout } = props;
  const can = permissions(scope);
  const parentId = scope.issue.state.global.parentId;
  const parent = scope.issues.find((t) => t.header.id === parentId);
  const candidates = parentCandidates(scope.issue, scope.issues);
  return (
    <Row layout={layout} label={t("issue.property.parent")}>
      <Picker
        label={t("issue.property.parent")}
        items={[
          ...(parentId
            ? [{ value: "none", label: t("issue.parent.remove") }]
            : []),
          ...issueItems(candidates, (t) => keyOf(scope, t)),
        ]}
        selected={parentId ? [parentId] : []}
        disabled={!can.edit}
        onPick={(value) =>
          void edit.edit(
            Issue.actions.setParent({
              parentId: value === "none" ? null : value,
              at: at(),
            }),
          )
        }
        trigger={
          <Trigger
            layout={layout}
            label={t("issue.property.parent")}
            readOnly={!can.edit}
            muted={!parent}
            isNamed={!!parent}
          >
            <GitFork aria-hidden className="size-3.5" />
            <span className="truncate">
              {parent ? keyOf(scope, parent) : t("issue.parent.none")}
            </span>
          </Trigger>
        }
      />
    </Row>
  );
}

/**
 * Who created the issue and when (03 "Issue"): `createdBy` and `createdAt`
 * on INIT_ISSUE are overrides for the bot's imports, so they count only
 * when the workspace's bot signed it. Anyone else's INIT_ISSUE shows its
 * signer and the operation's time, as the index does. Without the operation
 * (still loading), the state's values stand in.
 */
export function creationOf(
  scope: IssueScope,
  operations: readonly Operation[] | undefined,
): { address: string | null; webhook?: string | null; at: string } {
  const state = scope.issue.state.global;
  const init = operations?.find((o) => o.action.type === "INIT_ISSUE");
  const signer = init?.action.context?.signer;
  const bot = scope.workspace.state.global.switchboard.appKey;
  if (!init || (bot && signer?.app?.key === bot))
    return {
      address: state.createdBy.address ?? null,
      webhook: webhookOf(state.createdBy, [{ appKey: bot }]),
      at: state.createdAt,
    };
  const time = init.timestampUtcMs;
  const ms = typeof time === "number" ? time : Date.parse(time) || Number(time);
  return {
    address: signer?.user?.address?.toLowerCase() ?? null,
    at: Number.isFinite(ms) ? new Date(ms).toISOString() : state.createdAt,
  };
}

/** Created by and when, Source, Previous keys (05 "Issue detail layout", Details group). */
export function DetailsGroup(props: {
  scope: IssueScope;
  operations?: readonly Operation[];
  now?: Date;
}) {
  const { scope } = props;
  const state = scope.issue.state.global;
  const now = props.now ?? new Date();
  const created = creationOf(scope, props.operations);
  const former = state.formerNumbers.map((f) => {
    const project = scope.projects.find((p) => p.header.id === f.projectId);
    return `${project?.state.global.key ?? "?"}-${f.number}`;
  });
  return (
    <dl className="grid grid-cols-[6rem_1fr] gap-x-2 gap-y-1.5 text-xs">
      <dt className="text-muted-foreground">{t("issue.details.created")}</dt>
      <dd>
        {t("issue.details.createdBy", {
          who: created.webhook
            ? t("issue.details.webhook", { name: created.webhook })
            : personName(scope, created.address) || t("issue.actor.system"),
          when: formatRelative(created.at, now),
        })}
      </dd>
      <dt className="text-muted-foreground">{t("issue.details.source")}</dt>
      <dd>
        {state.github
          ? `${state.github.owner}/${state.github.name}#${state.github.number}`
          : t("issue.details.native")}
      </dd>
      {former.length > 0 && (
        <>
          <dt className="text-muted-foreground">{t("issue.details.former")}</dt>
          <dd>{former.join(", ")}</dd>
        </>
      )}
    </dl>
  );
}

/** The breadcrumb's ancestor keys (05 "Sub-issues"): `Project › IY-12 › IY-42`. */
export function ancestorKeys(scope: IssueScope) {
  return ancestorsOf(scope.issue.header.id, scope.issues)
    .reverse()
    .map((t: IssueDocument) => ({ id: t.header.id, key: keyOf(scope, t) }));
}
