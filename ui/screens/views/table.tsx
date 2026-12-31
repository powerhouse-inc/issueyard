// The table of 06 "Table" and 12 §5.1: virtualized 40 px rows under a sticky
// header, 32 px group headers, sortable and resizable columns, a checkbox
// column, inline pickers and a quick-add row per section. On a phone the rows
// have two lines and no columns (table-phone-row.tsx).
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight } from "lucide-react";
import {
  memo,
  useCallback,
  useMemo,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { Button } from "../../components/ui/button.js";
import { Checkbox } from "../../components/ui/checkbox.js";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "../../components/ui/context-menu.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import type { IssueRow } from "../../lib/index-api.js";
import { cn } from "../../lib/utils.js";
import { formatDate, formatRelative, t } from "../../strings/index.js";
import { GroupGlyph } from "./board.js";
import { isEditable, PickerCell } from "./cell-picker.js";
import { useIsNarrow } from "./hooks.js";
import { cellId, type LoadedGroup } from "./model/compose.js";
import type { OrderBy, Property, TableDisplay } from "./model/display.js";
import {
  collapsedByDefault,
  describeGroup,
  isCollapsed,
} from "./model/groups.js";
import { projectById, issueKey, rowSessions } from "./model/workspace.js";
import {
  Pill,
  RowAgentMark,
  SubIssueProgress,
  IssueStatusIcon,
} from "./issue-bits.js";
import { IssueMenuItems } from "./issue-menu.js";
import { Hits } from "./search/hits.js";
import { PHONE_ROW, PhoneRowContent } from "./table-phone-row.js";
import { QuickAdd } from "./table-quick-add.js";
import { NestToggle } from "./tree/nested.js";
import type { RelationRow } from "../../lib/index-api.js";
import { CHILDREN_SHOWN, relationFrom } from "./tree/use-tree.js";
import { useStillView, useView, type Selection } from "./view-context.js";

const ROW = 40;
const HEADER = 32;

/** Columns that sort, with the ordering field each sets (06 "Table"). */
const SORTS: Partial<Record<Property | "title" | "key", OrderBy>> = {
  key: "key",
  title: "title",
  status: "status",
  priority: "priority",
  assignees: "assignee",
  estimate: "estimate",
  startDate: "startDate",
  dueDate: "dueDate",
  created: "created",
  updated: "updated",
};

// Default column widths. Each fits its longest value in the cell's padding
// and icon: Priority's is "No priority".
const WIDTH: Partial<Record<Property, number>> = {
  priority: 132,
  labels: 180,
  assignees: 120,
  dueDate: 110,
  startDate: 110,
  updated: 110,
  created: 110,
  estimate: 80,
  project: 100,
  status: 140,
  key: 90,
};

/** One line of the table. `id` is its own as long as it stays, wherever it moves. */
type Item = { id: string; group: LoadedGroup } & (
  | { kind: "header" }
  | { kind: "row"; row: IssueRow }
  | { kind: "child"; row: IssueRow }
  | { kind: "relation"; relation: RelationRow; of: IssueRow }
  | { kind: "more" }
  | { kind: "add" }
);

export const Table = memo(function Table() {
  const view = useView();
  const display = view.display.table;
  const parent = useRef<HTMLDivElement>(null);
  const coarse =
    typeof window !== "undefined" &&
    window.matchMedia?.("(pointer: coarse)").matches;
  const phone = useIsNarrow(640);
  const flat = display.group === "none";
  const properties = display.properties;
  const widthOf = (p: Property | "title") =>
    display.columnWidths[p] ?? (p === "title" ? undefined : (WIDTH[p] ?? 120));
  const columns = [
    coarse ? "40px" : "36px",
    display.columnWidths.title
      ? `${display.columnWidths.title}px`
      : "minmax(220px,1fr)",
    ...properties.map((p) => `${widthOf(p)}px`),
  ].join(" ");
  const template = phone ? "0 minmax(0,1fr)" : columns;

  const items = useMemo(() => {
    const list: Item[] = [];
    for (const group of view.groups) {
      const id = cellId(group.key, group.subKey);
      const collapsed =
        !flat &&
        isCollapsed(
          display.groupCollapse,
          id,
          collapsedByDefault(
            group.key,
            display.group,
            view.data,
            view.scope,
            view.myIssues,
          ),
        );
      if (!flat) list.push({ kind: "header", group, id });
      if (collapsed) continue;
      for (const row of group.rows) {
        const at = `${id}:${row.id}`;
        list.push({ kind: "row", row, group, id: at });
        for (const relation of view.tree.relationsOf(row.id))
          list.push({
            kind: "relation",
            relation,
            of: row,
            group,
            id: `${at}:${relation.id}`,
          });
        if (view.tree.nested && row.childCount > 0 && view.tree.isOpen(row.id))
          for (const child of (view.tree.childrenOf(row.id) ?? []).slice(
            0,
            CHILDREN_SHOWN,
          ))
            list.push({
              kind: "child",
              row: child,
              group,
              id: `${at}:${child.id}`,
            });
      }
      if (group.hasMore && group.rows.length < group.count)
        list.push({ kind: "more", group, id: `${id}:more` });
      if (view.canEdit) list.push({ kind: "add", group, id: `${id}:add` });
    }
    return list;
  }, [
    view.groups,
    view.data,
    view.scope,
    view.myIssues,
    view.canEdit,
    view.tree,
    display,
    flat,
  ]);

  // All titles start at the same place: after the longest number.
  const longestKey = useMemo(
    () =>
      items.reduce((longest, item) => {
        if (item.kind !== "row") return longest;
        const key = issueKey(item.row, view.data);
        return key.length > longest.length ? key : longest;
      }, ""),
    [items, view.data],
  );

  const heightOf = (item: Item) => {
    if (item.kind === "header") return coarse ? ROW : HEADER;
    const isIssue = item.kind === "row" || item.kind === "child";
    return phone && isIssue ? PHONE_ROW : ROW;
  };
  // The keys keep a half-typed title with its section, and a new function
  // makes the virtualizer read the heights again.
  const keyOf = useCallback(
    (i: number) =>
      `${phone ? "phone" : "wide"}:${items[i].kind}:${items[i].id}`,
    [items, phone],
  );

  // TanStack Virtual returns fresh functions each render; nothing here is memoized on them.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parent.current,
    estimateSize: (i) => heightOf(items[i]),
    getItemKey: keyOf,
    overscan: 12,
  });

  const onScroll = () => {
    const el = parent.current;
    const next = items.find((i) => i.kind === "more");
    // Without more to load the page needn't be measured.
    if (!el || !next) return;
    if (el.scrollTop + el.clientHeight > el.scrollHeight * 0.75)
      void view.list.loadMore(next.group.key, next.group.subKey);
  };

  // On a row of a selection, a change in a cell covers the selection.
  const { selection, rowOf } = view;
  const chosen = useMemo(
    () => [...selection.ids].flatMap((id) => rowOf(id) ?? []),
    [selection.ids, rowOf],
  );
  const lineOf = (row: IssueRow) => ({
    row,
    template,
    phone,
    selected: selection.ids.has(row.id) ? chosen : undefined,
    focused: selection.focused === row.id,
    when: formatRelative(row.updatedAt),
    selecting: selection.ids.size > 0,
    onFocus: selection.setFocused,
    onPick: selection.click,
    onToggle: selection.toggle,
  });

  const first = virtualizer.getVirtualItems()[0];
  const stickyGroup = !flat && first ? groupAt(items, first.index) : undefined;

  return (
    <div
      ref={parent}
      onScroll={onScroll}
      data-testid="issue-table"
      role="grid"
      aria-rowcount={items.length}
      className="relative h-full overflow-auto"
      style={
        { "--iy-longest-key": JSON.stringify(longestKey) } as CSSProperties
      }
    >
      {!phone && <HeaderRow template={template} />}
      {stickyGroup && (
        <div
          className={cn(
            "sticky z-10 h-0",
            phone ? "top-0" : "top-8 pointer-coarse:top-10",
          )}
        >
          <GroupHeader group={stickyGroup} template={template} />
        </div>
      )}
      <div
        className={cn("relative", !phone && "min-w-fit")}
        style={{ height: virtualizer.getTotalSize() }}
      >
        {virtualizer.getVirtualItems().map((v) => {
          const item = items[v.index];
          return (
            <div
              key={v.key}
              className="absolute inset-x-0"
              style={{ transform: `translateY(${v.start}px)`, height: v.size }}
            >
              {item.kind === "header" && (
                <GroupHeader group={item.group} template={template} />
              )}
              {item.kind === "row" && <Row {...lineOf(item.row)} />}
              {item.kind === "child" && <Row {...lineOf(item.row)} nested />}
              {item.kind === "relation" && (
                <RelationRowLine
                  relation={item.relation}
                  of={item.of}
                  template={template}
                />
              )}
              {item.kind === "more" && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="ms-9 h-10 max-sm:ms-0!"
                  onClick={() =>
                    void view.list.loadMore(item.group.key, item.group.subKey)
                  }
                >
                  {t("views.table.more", {
                    count: item.group.count - item.group.rows.length,
                  })}
                </Button>
              )}
              {item.kind === "add" && <QuickAdd group={item.group} />}
            </div>
          );
        })}
      </div>
    </div>
  );
});

function groupAt(items: Item[], index: number): LoadedGroup | undefined {
  for (let i = index; i >= 0; i--) {
    const item = items[i];
    if (item.kind === "header") return i === index ? undefined : item.group;
  }
  return undefined;
}

/** Reads the view itself, so a step of the scroll doesn't draw it again. */
const HeaderRow = memo(function HeaderRow(props: { template: string }) {
  const view = useView();
  const display = view.display.table;
  const setTable = (patch: Partial<TableDisplay>) =>
    view.setDisplay({ ...view.display, table: { ...display, ...patch } });
  return (
    <div
      role="row"
      className="sticky top-0 z-10 grid h-8 pointer-coarse:h-10 min-w-fit items-center border-b bg-background text-xs text-muted-foreground"
      style={{ gridTemplateColumns: props.template }}
    >
      <span />
      <HeaderCell
        column="title"
        label={t("views.property.title")}
        onWidth={(w) =>
          setTable({ columnWidths: { ...display.columnWidths, title: w } })
        }
      />
      {display.properties.map((p) => (
        <HeaderCell
          key={p}
          column={p}
          label={t(`views.property.${p}`)}
          onWidth={(w) =>
            setTable({ columnWidths: { ...display.columnWidths, [p]: w } })
          }
        />
      ))}
    </div>
  );
});

function HeaderCell(props: {
  column: Property | "title";
  label: string;
  onWidth(width: number): void;
}) {
  const view = useView();
  const sort = SORTS[props.column];
  const ordering = view.display.table.ordering;
  const active = sort && ordering.field === sort;
  const startResize = (event: PointerEvent) => {
    event.preventDefault();
    const cell = (event.currentTarget as HTMLElement).parentElement!;
    const start = event.clientX;
    const width = cell.getBoundingClientRect().width;
    const move = (e: globalThis.PointerEvent) => {
      cell.style.width = `${Math.min(800, Math.max(56, width + e.clientX - start))}px`;
    };
    const up = (e: globalThis.PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      props.onWidth(
        Math.round(
          Math.min(
            800,
            Math.max(
              props.column === "title" ? 220 : 56,
              width + e.clientX - start,
            ),
          ),
        ),
      );
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const setOrdering = (direction: "asc" | "desc") =>
    view.setDisplay({
      ...view.display,
      table: { ...view.display.table, ordering: { field: sort!, direction } },
    });
  return (
    <div
      role="columnheader"
      className="relative flex h-full min-w-0 items-center px-2"
    >
      {sort ? (
        <DropdownMenu>
          <DropdownMenuTrigger className="flex min-w-0 items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
            <span className="truncate">{props.label}</span>
            {active &&
              (ordering.direction === "asc" ? (
                <ArrowUp className="size-3" />
              ) : (
                <ArrowDown className="size-3" />
              ))}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={() => setOrdering("asc")}>
              {t("views.table.sortAsc")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setOrdering("desc")}>
              {t("views.table.sortDesc")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span className="truncate">{props.label}</span>
      )}
      <span
        aria-hidden
        onPointerDown={startResize}
        className="absolute inset-y-1 end-0 w-1 cursor-col-resize rounded-sm hover:bg-border"
      />
    </div>
  );
}

function GroupHeader(props: { group: LoadedGroup; template: string }) {
  const view = useView();
  const display = view.display.table;
  const { group } = props;
  const id = cellId(group.key, group.subKey);
  const meta = describeGroup(group.key, display.group, view.data, view.scope);
  const sub = group.subKey
    ? describeGroup(group.subKey, display.subGroup, view.data, view.scope)
    : null;
  const collapsed = isCollapsed(
    display.groupCollapse,
    id,
    collapsedByDefault(
      group.key,
      display.group,
      view.data,
      view.scope,
      view.myIssues,
    ),
  );
  const estimates = view.data.projects.some((p) => p.features.estimates);
  return (
    <button
      type="button"
      data-testid="table-group"
      data-group={group.key}
      aria-expanded={!collapsed}
      onClick={() =>
        view.setDisplay({
          ...view.display,
          table: {
            ...display,
            groupCollapse: { ...display.groupCollapse, [id]: !collapsed },
          },
        })
      }
      className="flex h-8 pointer-coarse:h-10 w-full items-center gap-2 bg-muted px-3 text-start text-sm font-medium"
    >
      {collapsed ? (
        <ChevronRight className="size-3.5" />
      ) : (
        <ChevronDown className="size-3.5" />
      )}
      <GroupGlyph meta={meta} />
      {meta.label}
      {sub && <span className="text-muted-foreground">{sub.label}</span>}
      <span className="text-xs font-normal text-muted-foreground tabular-nums">
        {group.count}
      </span>
      {estimates && group.estimateSum != null && (
        <span className="text-xs font-normal text-muted-foreground tabular-nums">
          {t("views.board.estimate", { sum: group.estimateSum })}
        </span>
      )}
    </button>
  );
}

function RelationRowLine(props: {
  relation: RelationRow;
  of: IssueRow;
  template: string;
}) {
  const { label, other } = relationFrom(props.relation, props.of.id);
  return (
    <div
      role="row"
      data-testid="relation-row"
      className="grid h-10 min-w-fit items-center border-b border-border/60 text-xs text-muted-foreground"
      style={{ gridTemplateColumns: props.template }}
    >
      <span />
      <span className="flex min-w-0 items-center gap-1.5 ps-8 pe-2">
        <span className="shrink-0">{t(`views.relation.${label}`)}</span>
        <span className="shrink-0 tabular-nums text-foreground">
          {other.key ?? ""}
        </span>
        <span className="truncate">{other.title}</span>
      </span>
    </div>
  );
}

const Row = memo(function Row(props: {
  row: IssueRow;
  template: string;
  phone: boolean;
  nested?: boolean;
  /** The whole selection, when this row is in it. */
  selected: readonly IssueRow[] | undefined;
  focused: boolean;
  /** How long ago it changed, as it says: another text draws it again. */
  when: string;
  /** Something is selected, here or elsewhere. */
  selecting: boolean;
  onFocus: Selection["setFocused"];
  onPick: Selection["click"];
  onToggle: Selection["toggle"];
}) {
  const view = useStillView();
  const { row, focused, selecting } = props;
  const selected = !!props.selected;
  const project = projectById(view.data, row.projectId);
  const targets = props.selected ?? [row];
  // The agent mark ends the title unless the agent has its own column.
  const titleMark =
    !view.display.table.properties.includes("agent") &&
    rowSessions(view.data, row).length > 0;
  const cell = (p: Property) => {
    switch (p) {
      case "updated":
        return (
          <span className="truncate text-xs text-muted-foreground">
            {props.when}
          </span>
        );
      case "created":
        return (
          <span className="truncate text-xs text-muted-foreground">
            {formatDate(row.createdAt.slice(0, 10))}
          </span>
        );
      case "project":
        return <Pill>{project?.key}</Pill>;
      case "key":
        return (
          <span className="text-xs text-muted-foreground tabular-nums">
            {issueKey(row, view.data)}
          </span>
        );
      case "subIssueProgress":
        return <SubIssueProgress row={row} />;
      case "agent":
        return <RowAgentMark row={row} data={view.data} />;
      case "comments":
        return row.commentCount ? (
          <span className="text-xs tabular-nums">{row.commentCount}</span>
        ) : null;
      default:
        return null;
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") view.openIssue(row);
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="row"
          tabIndex={0}
          data-testid={props.nested ? "nested-row" : "issue-row"}
          data-issue={row.key ?? row.id}
          aria-selected={selected}
          onFocus={() => props.onFocus(row.id)}
          onKeyDown={onKeyDown}
          onClick={(event) => {
            props.onFocus(row.id);
            if (!props.onPick(row, event)) view.openIssue(row);
          }}
          className={cn(
            props.phone ? "flex h-15" : "grid h-10 min-w-fit",
            "group/row cursor-default items-center border-b border-border/60 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            selected
              ? "bg-kanban-card-selected inset-ring-2 inset-ring-ring"
              : row.blocked
                ? "bg-row-blocked hover:bg-row-blocked-hover"
                : "hover:bg-accent",
            focused && "ring-1 ring-ring/40 ring-inset",
          )}
          style={
            props.phone ? undefined : { gridTemplateColumns: props.template }
          }
        >
          {props.phone ? (
            <PhoneRowContent
              row={row}
              nested={props.nested}
              selected={selected}
              selecting={selecting}
              onToggle={props.onToggle}
            />
          ) : (
            <>
              <span
                className="flex justify-center"
                onClick={(event) => event.stopPropagation()}
              >
                <Checkbox
                  aria-label={t("views.table.select", {
                    key: issueKey(row, view.data),
                  })}
                  checked={selected}
                  onCheckedChange={() => props.onToggle(row.id)}
                  className={cn(
                    !selecting &&
                      "[@media(hover:hover)]:opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100",
                  )}
                />
              </span>
              <span
                className={cn(
                  "@container/title flex min-w-0 items-center gap-2 px-2",
                  props.nested && "ps-8",
                )}
              >
                {!props.nested && view.tree.nested && row.childCount > 0 && (
                  <NestToggle row={row} className="-ms-1" />
                )}
                <IssueStatusIcon row={row} data={view.data} />
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums after:invisible after:block after:h-0 after:overflow-hidden after:content-(--iy-longest-key)">
                  {issueKey(row, view.data)}
                </span>
                <Hits
                  text={row.title}
                  query={view.search}
                  className="truncate"
                />
                {titleMark && (
                  <span className="ms-auto flex shrink-0 ps-2">
                    <RowAgentMark row={row} data={view.data} />
                  </span>
                )}
              </span>
              {view.display.table.properties.map((p) =>
                isEditable(p) ? (
                  <PickerCell
                    key={p}
                    row={row}
                    targets={targets}
                    property={p}
                  />
                ) : (
                  <span
                    key={p}
                    className="flex min-w-0 items-center gap-1 overflow-hidden px-2"
                  >
                    {cell(p)}
                  </span>
                ),
              )}
            </>
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        <IssueMenuItems row={row} kind="context" />
      </ContextMenuContent>
    </ContextMenu>
  );
});
