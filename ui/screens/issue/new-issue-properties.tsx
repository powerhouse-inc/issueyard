import {
  CalendarDays,
  ChevronDown,
  GitFork,
  Hash,
  Tag,
  UserRound,
} from "lucide-react";
import { Fragment, useState, type ComponentProps, type ReactNode } from "react";
import { PriorityIcon } from "../../components/priority-icon.js";
import { StatusIcon } from "../../components/status-icon.js";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import type { Priority } from "../../lib/index-api.js";
import { orderedStatuses } from "../../lib/statuses.js";
import { cn } from "../../lib/utils.js";
import type {
  IssueDocument,
  MemberProfile,
  ProjectDocument,
} from "../../lib/workspace.js";
import { formatNearDate, t } from "../../strings/index.js";
import { CyclePill } from "../cycles/new-issue-pill.js";
import { InitiativePill } from "../initiatives/new-issue-pill.js";
import { viewerClock } from "../views/model/query.js";
import { LabelPicker } from "./label-picker.js";
import type { Draft } from "./new-issue-dialog.js";
import { Picker, issueItems, memberItems } from "./picker.js";
import { EstimatePicker, PRIORITIES, PRIORITY_LABEL } from "./properties.js";

const MORE_KEY = "issueyard:new-issue-more";
const readMore = () => {
  try {
    return localStorage.getItem(MORE_KEY) === "1";
  } catch {
    return false;
  }
};
const writeMore = (isOpen: boolean) => {
  try {
    if (isOpen) localStorage.setItem(MORE_KEY, "1");
    else localStorage.removeItem(MORE_KEY);
  } catch {
    // Without storage it stays as chosen until the dialog closes.
  }
};

/**
 * The properties of a new issue (05 "New-issue dialog"): five always, the
 * others behind "More", except those that have a value.
 */
export function NewIssueProperties(props: {
  draft: Draft;
  project: ProjectDocument | undefined;
  issues: IssueDocument[];
  members: readonly MemberProfile[];
  me: string | undefined;
  canCreateLabels: boolean;
  keyOf: (issue: IssueDocument) => string;
  onChange: (change: Partial<Draft>) => void;
  onLabel: (labelId: string) => void;
}) {
  const { draft, project, onChange } = props;
  const [isOpen, setIsOpen] = useState(readMore);
  const p = project?.state.global;
  const status = p?.statuses.find((s) => s.id === draft.statusId);
  const people = memberItems(props.members, props.me);
  const [assignee, ...otherAssignees] = draft.assignees;
  const assigned =
    otherAssignees.length === 0
      ? people.find((person) => person.value === assignee?.toLowerCase())?.label
      : undefined;
  const parent = props.issues.find((x) => x.header.id === draft.parentId);

  const more = [
    {
      name: "estimate",
      isOffered: p?.features.estimates,
      hasValue: draft.estimate !== null,
      field: (
        <EstimatePicker
          value={draft.estimate}
          onChange={(estimate) => onChange({ estimate })}
          trigger={
            <PropertyPill
              name={t("issue.property.estimate")}
              icon={<Hash aria-hidden className="size-3.5 shrink-0" />}
              value={
                draft.estimate === null
                  ? undefined
                  : t("issue.new.points", { points: draft.estimate })
              }
            />
          }
        />
      ),
    },
    {
      name: "startDate",
      isOffered: true,
      hasValue: draft.startDate !== null,
      field: (
        <DatePill
          name={t("issue.property.startDate")}
          before={t("issue.new.start")}
          value={draft.startDate}
          max={draft.dueDate ?? undefined}
          onChange={(startDate) => onChange({ startDate })}
        />
      ),
    },
    {
      name: "cycle",
      isOffered: p?.features.cycles,
      hasValue: draft.cycleId !== null,
      field: (
        <CyclePill
          projectId={draft.projectId}
          value={draft.cycleId}
          onChange={(cycleId) => onChange({ cycleId })}
        />
      ),
    },
    {
      name: "initiative",
      isOffered: p?.features.initiatives,
      hasValue: draft.initiativeId !== null,
      field: (
        <InitiativePill
          projectId={draft.projectId}
          value={draft.initiativeId}
          onChange={(initiativeId) => onChange({ initiativeId })}
        />
      ),
    },
    {
      name: "parent",
      isOffered: p?.features.subIssues ?? true,
      hasValue: draft.parentId !== null,
      field: (
        <Picker
          label={t("issue.property.parent")}
          items={issueItems(
            props.issues.filter(
              (x) => x.state.global.projectId === draft.projectId,
            ),
            props.keyOf,
          )}
          selected={draft.parentId ? [draft.parentId] : []}
          onPick={(parentId) =>
            onChange({
              parentId: parentId === draft.parentId ? null : parentId,
            })
          }
          trigger={
            <PropertyPill
              name={t("issue.property.parent")}
              icon={<GitFork aria-hidden className="size-3.5 shrink-0" />}
              before={t("issue.property.parent")}
              value={parent && props.keyOf(parent)}
            />
          }
        />
      ),
    },
  ].filter((property) => property.isOffered);

  return (
    <div className="flex flex-wrap gap-2">
      <Picker
        label={t("issue.property.status")}
        items={
          p
            ? orderedStatuses(p.statuses).map((s) => ({
                value: s.id,
                label: s.name,
                icon: <StatusIcon category={s.category} color={s.color} />,
              }))
            : []
        }
        selected={[draft.statusId]}
        onPick={(statusId) => onChange({ statusId })}
        trigger={
          <PropertyPill
            name={t("issue.property.status")}
            icon={
              status && (
                <StatusIcon category={status.category} color={status.color} />
              )
            }
            value={status?.name}
          />
        }
      />
      <Picker
        label={t("issue.property.priority")}
        items={PRIORITIES.map((value) => ({
          value,
          label: t(PRIORITY_LABEL[value]),
          icon: <PriorityIcon priority={value} />,
        }))}
        selected={[draft.priority]}
        onPick={(value) => onChange({ priority: value as Priority })}
        trigger={
          <PropertyPill
            name={t("issue.property.priority")}
            icon={<PriorityIcon priority={draft.priority} />}
            value={
              draft.priority === "NONE"
                ? undefined
                : t(PRIORITY_LABEL[draft.priority])
            }
          />
        }
      />
      <Picker
        label={t("issue.property.assignees")}
        multiple
        items={people.map((item) => ({
          ...item,
          disabled:
            draft.assignees.length >= 10 &&
            !draft.assignees.includes(item.value),
        }))}
        selected={draft.assignees}
        onPick={(address) =>
          onChange({
            assignees: draft.assignees.includes(address)
              ? draft.assignees.filter((a) => a !== address)
              : [...draft.assignees, address].slice(0, 10),
          })
        }
        trigger={
          <PropertyPill
            name={t("issue.new.assignee")}
            icon={<UserRound aria-hidden className="size-3.5 shrink-0" />}
            value={
              draft.assignees.length === 0
                ? undefined
                : (assigned ??
                  t("issue.new.assigneeCount", {
                    count: draft.assignees.length,
                  }))
            }
          />
        }
      />
      <LabelPicker
        project={project}
        selected={draft.labelIds}
        canCreate={props.canCreateLabels}
        onPick={props.onLabel}
        trigger={
          <PropertyPill
            name={t("issue.property.labels")}
            icon={<Tag aria-hidden className="size-3.5 shrink-0" />}
            value={draft.labelIds
              .map((id) => p?.labels.find((l) => l.id === id)?.name)
              .filter(Boolean)
              .join(", ")}
          />
        }
      />
      <DatePill
        name={t("issue.property.dueDate")}
        before={t("issue.new.due")}
        value={draft.dueDate}
        min={draft.startDate ?? undefined}
        onChange={(dueDate) => onChange({ dueDate })}
      />
      {more.map(
        ({ name, hasValue, field }) =>
          (isOpen || hasValue) && <Fragment key={name}>{field}</Fragment>,
      )}
      {more.some(({ hasValue }) => !hasValue) && (
        <button
          type="button"
          aria-expanded={isOpen}
          className="inline-flex h-7 items-center gap-1 rounded-sm px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground max-md:min-h-10"
          onClick={() => {
            setIsOpen(!isOpen);
            writeMore(!isOpen);
          }}
        >
          {t(isOpen ? "issue.new.less" : "issue.new.more")}
          <ChevronDown
            aria-hidden
            className={cn("size-3.5 shrink-0", isOpen && "rotate-180")}
          />
        </button>
      )}
    </div>
  );
}

/** A property that opens its picker: its name while it is empty, then its value. */
export function PropertyPill(
  props: {
    name: string;
    icon?: ReactNode;
    /** Goes before a value that doesn't explain itself. */
    before?: ReactNode;
    value?: string;
  } & Omit<ComponentProps<"button">, "name" | "value">,
) {
  const { name, icon, before, value, children, className, ...rest } = props;
  return (
    <button
      type="button"
      aria-label={value ? t("issue.new.property", { name, value }) : name}
      {...rest}
      className={cn(
        "iy-property inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-sm px-2 text-xs hover:bg-accent max-md:min-h-10",
        value ? "bg-muted" : "text-muted-foreground",
        className,
      )}
    >
      {icon}
      {value && before && (
        <span className="shrink-0 text-muted-foreground">{before}</span>
      )}
      <span className="truncate">{value || name}</span>
      {children}
    </button>
  );
}

function DatePill(props: {
  name: string;
  before: string;
  value: string | null;
  min?: string;
  max?: string;
  onChange: (value: string | null) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <PropertyPill
          name={props.name}
          icon={<CalendarDays aria-hidden className="size-3.5 shrink-0" />}
          before={props.before}
          value={
            props.value
              ? formatNearDate(props.value, viewerClock().today)
              : undefined
          }
        />
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-56 flex-col gap-2 p-2">
        <Input
          type="date"
          aria-label={props.name}
          min={props.min}
          max={props.max}
          defaultValue={props.value ?? ""}
          className="h-8"
          onChange={(e) => {
            const day = e.target.value;
            if (!day) return;
            if (
              (props.min && day < props.min) ||
              (props.max && day > props.max)
            )
              return;
            props.onChange(day);
          }}
        />
        <Button variant="ghost" size="sm" onClick={() => props.onChange(null)}>
          {t("issue.date.clear")}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
