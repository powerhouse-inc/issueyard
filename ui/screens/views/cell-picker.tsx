// The table's cells that change what they show (06 "Table"): the whole cell
// opens the picker the detail view has for that property, on the current
// value. On a row of a selection the change covers the selection, as in the
// issue menu.
import {
  CalendarDays,
  CalendarRange,
  CircleDashed,
  Hash,
  Tag,
  Target,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import type { IssueRow, Priority } from "../../lib/index-api.js";
import { orderedStatuses } from "../../lib/statuses.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { t, type MessageKey } from "../../strings/index.js";
import { utcDay } from "../cycles/model.js";
import { cycleItems } from "../cycles/issue-cycle.js";
import { DATE_SHORTCUTS, dateShortcuts } from "../issue/dates.js";
import { LabelPicker } from "../issue/label-picker.js";
import { memberItems, Picker } from "../issue/picker.js";
import { ASSIGNEE_LIMIT, EstimatePicker } from "../issue/properties.js";
import {
  assigneeNames,
  Avatars,
  DuePill,
  FittedLabelPills,
  fullDay,
  IssueStatusIcon,
  PriorityMark,
  rowLabels,
} from "./issue-bits.js";
import { PriorityIcon, StatusIcon } from "./marks.js";
import type { Property } from "./model/display.js";
import { planBulk, type BulkChange } from "./model/edits.js";
import { PRIORITIES, statusesInScope } from "./model/groups.js";
import { viewerClock } from "./model/query.js";
import {
  isAdmin,
  mergeKey,
  projectById,
  type LabelInfo,
  type ViewsWorkspace,
} from "./model/workspace.js";
import { useStillView } from "./view-context.js";

const NONE = "none";
/** Typing a year passes through 0002 and 0020, which nobody means. */
const FIRST_DAY = "1900-01-01";

const EMPTY_ICON = {
  status: CircleDashed,
  priority: null,
  assignees: UserRound,
  labels: Tag,
  estimate: Hash,
  startDate: CalendarDays,
  dueDate: CalendarDays,
  cycle: CalendarRange,
  initiative: Target,
} satisfies Partial<Record<Property, LucideIcon | null>>;

export type EditableProperty = keyof typeof EMPTY_ICON;

export const isEditable = (property: Property): property is EditableProperty =>
  property in EMPTY_ICON;

/** What a cell shows and how it is read out; null when the issue has no value. */
function contentOf(
  property: EditableProperty,
  row: IssueRow,
  data: ViewsWorkspace,
): { text: string; shown: ReactNode } | null {
  const project = projectById(data, row.projectId);
  const { today } = viewerClock();
  const words = (text: string | undefined) =>
    text
      ? { text, shown: <span className="truncate text-xs">{text}</span> }
      : null;
  switch (property) {
    case "status": {
      const status = project?.statuses.find((s) => s.id === row.statusId);
      return status
        ? {
            text: status.name,
            shown: (
              <>
                <IssueStatusIcon row={row} data={data} />
                <span className="truncate">{status.name}</span>
              </>
            ),
          }
        : null;
    }
    case "priority":
      return row.priority === "NONE"
        ? null
        : {
            text: t(`priority.${row.priority}`),
            shown: (
              <>
                <PriorityMark row={row} />
                <span className="truncate">
                  {t(`priority.${row.priority}`)}
                </span>
              </>
            ),
          };
    case "assignees":
      return row.assignees.length
        ? {
            text: assigneeNames(row, data).join(", "),
            shown: <Avatars row={row} data={data} />,
          }
        : null;
    case "labels": {
      const labels = rowLabels(row, data);
      return labels.length
        ? {
            text: labels.map((l) => l.name).join(", "),
            shown: <FittedLabelPills row={row} data={data} />,
          }
        : null;
    }
    case "estimate":
      return row.estimate == null
        ? null
        : {
            text: String(row.estimate),
            shown: <span className="text-xs tabular-nums">{row.estimate}</span>,
          };
    case "startDate":
    case "dueDate": {
      const date = row[property];
      const icon = property === "startDate" ? "start" : "due";
      return date
        ? {
            text: fullDay(date, today, icon),
            shown: <DuePill date={date} today={today} icon={icon} />,
          }
        : null;
    }
    case "cycle":
      return words(project?.cycles.find((c) => c.id === row.cycleId)?.name);
    case "initiative":
      return row.initiativeId
        ? words(
            data.initiatives?.get(row.initiativeId)?.title ??
              t(
                data.initiatives
                  ? "views.deleted.initiative"
                  : "initiatives.picker.loading",
              ),
          )
        : null;
  }
}

/** Whether the row's project has the feature a property belongs to (09 "Features"). */
function isOn(property: EditableProperty, row: IssueRow, data: ViewsWorkspace) {
  const features = projectById(data, row.projectId)?.features;
  switch (property) {
    case "estimate":
      return !!features?.estimates;
    case "cycle":
      return !!features?.cycles;
    case "initiative":
      return !!features?.initiatives;
    default:
      return true;
  }
}

/** A popover's events also reach the row it was opened from, which would open the issue. */
const keepInPopover = (event: SyntheticEvent) => {
  if (!event.currentTarget.contains(event.target as Node))
    event.stopPropagation();
};

/** One cell of `row`; `targets` are the issues a change in it covers. */
export function PickerCell(props: {
  row: IssueRow;
  targets: readonly IssueRow[];
  property: EditableProperty;
}) {
  const view = useStillView();
  const { row, property } = props;
  const content = contentOf(property, row, view.data);
  if (!view.canEdit || !isOn(property, row, view.data))
    return (
      <span className="flex min-w-0 items-center gap-1.5 overflow-hidden px-2">
        {content?.shown}
      </span>
    );
  return (
    <span
      className="flex h-full min-w-0"
      onClick={keepInPopover}
      onContextMenu={keepInPopover}
    >
      <CellPicker
        {...props}
        trigger={
          <CellButton property={property} value={content?.text}>
            {content?.shown}
          </CellButton>
        }
      />
    </span>
  );
}

/** Fills the cell. An empty one stays blank until the row is hovered or the cell has focus. */
function CellButton({
  property,
  value,
  children,
  onClick,
  ...props
}: {
  property: EditableProperty;
  value: string | undefined;
} & ComponentProps<"button">) {
  const Icon = EMPTY_ICON[property];
  const label = value
    ? t("views.cell.value", {
        property: t(`views.property.${property}`),
        value,
      })
    : t(`views.cell.set.${property}`);
  return (
    <button
      type="button"
      {...props}
      data-cell={property}
      aria-label={label}
      title={value ? undefined : label}
      onClick={(event) => {
        // With a modifier the click selects the row.
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.stopPropagation();
        onClick?.(event);
      }}
      onKeyDown={(event) => {
        // Enter on the row, and the view's shortcut, open the issue.
        if (event.key === "Enter") event.stopPropagation();
      }}
      className="group/cell flex h-full w-full min-w-0 items-center gap-1.5 overflow-hidden rounded-sm px-2 text-start outline-none hover:inset-ring-1 hover:inset-ring-input focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-expanded:inset-ring-1 aria-expanded:inset-ring-input"
    >
      {value ? (
        children
      ) : (
        <span
          aria-hidden
          className="flex text-muted-foreground [@media(hover:hover)]:opacity-0 group-hover/row:opacity-100! group-focus-visible/cell:opacity-100! group-aria-expanded/cell:opacity-100!"
        >
          {Icon ? (
            <Icon className="size-3.5" />
          ) : (
            <PriorityIcon priority="NONE" />
          )}
        </span>
      )}
    </button>
  );
}

function CellPicker(props: {
  row: IssueRow;
  targets: readonly IssueRow[];
  property: EditableProperty;
  trigger: ReactNode;
}) {
  const view = useStillView();
  const workspace = useWorkspace();
  const { row, targets, property, trigger } = props;
  const { data } = view;
  const inWorkspace = view.scope.kind === "workspace";
  const project = projectById(data, row.projectId);
  const oneProject = targets.every((r) => r.projectId === row.projectId);
  const change = (c: BulkChange) => void view.bulk(targets, c);
  const label = t(`views.property.${property}`);
  switch (property) {
    case "status": {
      const valueOf = (
        status: { id: string } & Parameters<typeof mergeKey>[0],
      ) => (inWorkspace ? mergeKey(status) : status.id);
      const choices =
        oneProject && project
          ? orderedStatuses(project.statuses).map((status) => ({
              value: valueOf(status),
              status,
            }))
          : statusesInScope(data, view.scope);
      const current = project?.statuses.find((s) => s.id === row.statusId);
      return (
        <Picker
          label={label}
          items={choices.map(({ value, status }) => ({
            value,
            label: status.name,
            group: t(
              `status.category.${status.category.toLowerCase()}` as MessageKey,
            ),
            icon: (
              <StatusIcon category={status.category} color={status.color} />
            ),
          }))}
          selected={current ? [valueOf(current)] : []}
          onPick={(value) => change({ kind: "status", value })}
          trigger={trigger}
        />
      );
    }
    case "priority":
      return (
        <Picker
          label={label}
          items={PRIORITIES.map((priority) => ({
            value: priority,
            label: t(`priority.${priority}`),
            icon: <PriorityIcon priority={priority} />,
          }))}
          selected={[row.priority]}
          onPick={(value) =>
            change({ kind: "priority", value: value as Priority })
          }
          trigger={trigger}
        />
      );
    case "assignees": {
      const isOnAll = (address: string) =>
        targets.every((r) => r.assignees.some((a) => a.address === address));
      const full = targets.filter((r) => r.assignees.length >= ASSIGNEE_LIMIT);
      const items = memberItems(
        workspace.workspace.state.global.members.filter((m) => {
          const role = workspace.roleFor(m.address);
          return role !== null && role !== "guest";
        }),
        data.viewer,
      ).map((item) => ({
        ...item,
        disabled: full.some(
          (r) => !r.assignees.some((a) => a.address === item.value),
        ),
      }));
      for (const { address } of row.assignees)
        if (address && !items.some((i) => i.value === address))
          items.push({
            value: address,
            label: t("role.former"),
            disabled: false,
          });
      return (
        <Picker
          label={label}
          multiple
          items={items}
          selected={items.map((i) => i.value).filter(isOnAll)}
          onPick={(value) =>
            change({
              kind: isOnAll(value) ? "removeAssignee" : "addAssignee",
              value,
            })
          }
          footer={
            full.length > 0 && (
              <p className="border-t px-3 py-2 text-xs text-muted-foreground">
                {t("issue.assignee.limit", { limit: ASSIGNEE_LIMIT })}
              </p>
            )
          }
          trigger={trigger}
        />
      );
    }
    case "labels":
      return <CellLabelPicker row={row} targets={targets} trigger={trigger} />;
    case "estimate":
      return (
        <EstimatePicker
          value={row.estimate ?? null}
          onChange={(value) => {
            if (targets.some((r) => (r.estimate ?? null) !== value))
              change({ kind: "estimate", value });
          }}
          trigger={trigger}
        />
      );
    case "startDate": {
      const ends = targets.flatMap((r) => r.dueDate ?? []).sort();
      return (
        <DatePicker
          label={label}
          value={row.startDate ?? null}
          max={ends[0]}
          onChange={(startDate) =>
            void view.apply({
              edits: targets.flatMap(
                (r) =>
                  planBulk(
                    [r],
                    { kind: "dates", startDate, dueDate: r.dueDate ?? null },
                    inWorkspace,
                    data,
                  ).edits,
              ),
              skipped: [],
            })
          }
          trigger={trigger}
        />
      );
    }
    case "dueDate": {
      const starts = targets.flatMap((r) => r.startDate ?? []).sort();
      return (
        <DatePicker
          label={label}
          value={row.dueDate ?? null}
          min={starts.at(-1)}
          onChange={(value) => change({ kind: "dueDate", value })}
          trigger={trigger}
        />
      );
    }
    case "cycle":
      return (
        <Picker
          label={label}
          items={
            oneProject
              ? cycleItems(
                  project?.cycles ?? [],
                  utcDay(new Date()),
                  row.cycleId,
                )
              : [{ value: NONE, label: t("views.value.noCycle") }]
          }
          selected={[row.cycleId ?? NONE]}
          onPick={(value) =>
            change({ kind: "cycle", value: value === NONE ? null : value })
          }
          trigger={trigger}
        />
      );
    case "initiative":
      return (
        <Picker
          label={label}
          items={[
            { value: NONE, label: t("initiatives.picker.none") },
            ...[...(data.initiatives ?? [])]
              .filter(
                ([id, { status }]) =>
                  id === row.initiativeId ||
                  (status !== "COMPLETED" && status !== "CANCELED"),
              )
              .map(([value, { title }]) => ({
                value,
                label: title,
                icon: <Target aria-hidden className="size-3.5" />,
              })),
          ]}
          selected={[row.initiativeId ?? NONE]}
          onPick={(value) =>
            change({ kind: "initiative", value: value === NONE ? null : value })
          }
          trigger={trigger}
        />
      );
  }
}

/** The project's labels; in a selection, a label of the same name counts as the same. */
function CellLabelPicker(props: {
  row: IssueRow;
  targets: readonly IssueRow[];
  trigger: ReactNode;
}) {
  const view = useStillView();
  const { projects } = useWorkspace();
  const { row, targets } = props;
  const { data } = view;
  const labels = projectById(data, row.projectId)?.labels ?? [];
  // A label made in the picker is set once the view's copy of the project has it.
  const made = useRef<string>(null);
  const nameOf = (label: LabelInfo) => label.name.toLowerCase();
  const isOnAll = (label: LabelInfo) =>
    targets.every((r) =>
      rowLabels(r, data).some((l) => nameOf(l) === nameOf(label)),
    );
  const pick = (id: string) => {
    const label = labels.find((l) => l.id === id);
    if (!label) {
      made.current = id;
      return;
    }
    void view.bulk(targets, {
      kind: isOnAll(label) ? "removeLabel" : "addLabel",
      value:
        view.scope.kind === "workspace" ? `name:${nameOf(label)}` : label.id,
    });
  };
  const pickMade = useEffectEvent(() => {
    const id = made.current;
    if (!id || !labels.some((l) => l.id === id)) return;
    made.current = null;
    pick(id);
  });
  useEffect(() => pickMade(), [data]);
  return (
    <LabelPicker
      project={projects.find((p) => p.header.id === row.projectId)}
      selected={labels.filter(isOnAll).map((l) => l.id)}
      canCreate={isAdmin(data.role)}
      onPick={pick}
      trigger={props.trigger}
    />
  );
}

/** The detail view's date popover (05 "Dates"): shortcuts, a field and Clear. */
function DatePicker(props: {
  label: string;
  value: string | null;
  min?: string;
  max?: string;
  onChange: (day: string | null) => void;
  trigger: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { min = FIRST_DAY, max } = props;
  const isAllowed = (day: string) => day >= min && (!max || day <= max);
  const set = (day: string | null) => {
    if (day && !isAllowed(day)) return;
    setOpen(false);
    if (day !== props.value) props.onChange(day);
  };
  const shortcuts = dateShortcuts(new Date());
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{props.trigger}</PopoverTrigger>
      <PopoverContent align="start" className="flex w-56 flex-col gap-1 p-2">
        {DATE_SHORTCUTS.map(([key, text]) => (
          <Button
            key={key}
            variant="ghost"
            size="sm"
            className="justify-start"
            disabled={!isAllowed(shortcuts[key])}
            onClick={() => set(shortcuts[key])}
          >
            {t(text)}
          </Button>
        ))}
        <Input
          type="date"
          aria-label={props.label}
          min={props.min}
          max={max}
          defaultValue={props.value ?? ""}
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
  );
}
