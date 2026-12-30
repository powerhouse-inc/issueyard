// The board on a phone (06 "Board"): the row of columns above it, which says
// where you are and brings you to a column, and the column it opens on.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import type { LoadedGroup } from "./model/compose.js";
import type { GroupMeta } from "./model/groups.js";

export type BoardColumn = {
  meta: GroupMeta;
  icon: ReactNode;
  count: number;
  /** Shown as a strip. */
  collapsed: boolean;
};

/** The column last in view on each board, for as long as the page lives. */
const lastInView = new Map<string, string>();

/** The column a board opens on: work in progress, else what comes next, else the first with cards. */
export function startColumn(columns: readonly BoardColumn[]) {
  const open = columns.filter((c) => !c.collapsed && c.count > 0);
  return (
    open.find((c) => c.meta.status?.category === "STARTED") ??
    open.find((c) => c.meta.status?.category === "UNSTARTED") ??
    open[0]
  );
}

/**
 * Whether `groups` are those of the view `viewId`. After a change of view the
 * list shows the last view's groups until its own arrive.
 */
export function useOwnGroups(viewId: string, groups: readonly LoadedGroup[]) {
  const [seen, setSeen] = useState({
    viewId,
    groups,
    stale: null as readonly LoadedGroup[] | null,
  });
  if (seen.viewId !== viewId)
    setSeen({
      viewId,
      groups,
      stale: seen.groups.length ? seen.groups : seen.stale,
    });
  else if (seen.groups !== groups) setSeen({ ...seen, groups });
  return groups.length > 0 && groups !== seen.stale;
}

/** How far each column that isn't a strip is from where the board's first one starts. */
function columnOffsets(board: HTMLElement) {
  const start =
    board.getBoundingClientRect().left +
    (parseFloat(getComputedStyle(board).paddingLeft) || 0);
  return [...board.querySelectorAll<HTMLElement>("section[data-group]")].map(
    (el) => ({
      key: el.dataset.group!,
      offset: el.getBoundingClientRect().left - start,
    }),
  );
}

function columnInView(board: HTMLElement) {
  let nearest: { key: string; offset: number } | undefined;
  for (const column of columnOffsets(board))
    if (!nearest || Math.abs(column.offset) < Math.abs(nearest.offset))
      nearest = column;
  return nearest?.key;
}

function showColumn(
  board: HTMLElement,
  key: string | undefined,
  behavior: ScrollBehavior,
) {
  const column = columnOffsets(board).find((c) => c.key === key);
  board.scrollTo({
    left: column ? board.scrollLeft + column.offset : 0,
    behavior,
  });
}

const gently = (): ScrollBehavior =>
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ? "instant"
    : "smooth";

export function ColumnRow(props: {
  /** The element that scrolls the columns sideways. */
  board: HTMLElement;
  /** What the board shows: its view and grouping. Each opens on its own column. */
  place: string;
  /** The counts are this view's. */
  loaded: boolean;
  columns: readonly BoardColumn[];
  onExpand: (key: string) => void;
}) {
  const { board, place, loaded, columns } = props;
  const row = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState<string>();
  /** The place that has had its first jump, or was moved by hand before it. */
  const placed = useRef<string>(undefined);
  /** The column a tap is on its way to: the ones it passes aren't marked. */
  const target = useRef<string>(undefined);

  const mark = (key: string | undefined) => {
    setCurrent(key);
    if (key && placed.current === place) lastInView.set(place, key);
  };
  const follow = useRef(mark);

  // On every render, as columns come, go, open and fold.
  useLayoutEffect(() => {
    follow.current = mark;
    if (loaded && placed.current !== place) {
      placed.current = place;
      target.current = undefined;
      const last = lastInView.get(place);
      const column =
        columns.find((c) => c.meta.key === last && !c.collapsed) ??
        startColumn(columns);
      showColumn(board, column?.meta.key, "instant");
    }
    if (!target.current) mark(columnInView(board));
  });

  useEffect(() => {
    const onScroll = () => {
      const key = columnInView(board);
      if (target.current && target.current !== key) return;
      target.current = undefined;
      follow.current(key);
    };
    const onScrollEnd = () => {
      target.current = undefined;
      follow.current(columnInView(board));
    };
    const onHand = () => {
      target.current = undefined;
      placed.current = place;
    };
    board.addEventListener("scroll", onScroll, { passive: true });
    board.addEventListener("scrollend", onScrollEnd);
    board.addEventListener("pointerdown", onHand);
    board.addEventListener("wheel", onHand, { passive: true });
    return () => {
      board.removeEventListener("scroll", onScroll);
      board.removeEventListener("scrollend", onScrollEnd);
      board.removeEventListener("pointerdown", onHand);
      board.removeEventListener("wheel", onHand);
    };
  }, [board, place]);

  // The row keeps the marked button in its middle.
  const shown = useRef(false);
  useLayoutEffect(() => {
    const el = row.current;
    const button = el?.querySelector<HTMLElement>("[aria-current]");
    if (!el || !button) return;
    el.scrollTo({
      left: button.offsetLeft - (el.clientWidth - button.offsetWidth) / 2,
      behavior: shown.current ? gently() : "instant",
    });
    shown.current = true;
  }, [current]);

  const open = ({ meta: { key }, collapsed }: BoardColumn) => {
    // The strip has to be a column before the board can go to it.
    if (collapsed) flushSync(() => props.onExpand(key));
    placed.current = place;
    target.current = key === columnInView(board) ? undefined : key;
    mark(key);
    showColumn(board, key, gently());
  };

  return (
    <div
      ref={row}
      role="group"
      aria-label={t("views.board.columns")}
      data-testid="board-column-row"
      className="relative flex shrink-0 gap-1 overflow-x-auto border-b px-3 py-1.5 [scrollbar-width:none]"
    >
      {columns.map((column) => (
        <button
          key={column.meta.key}
          type="button"
          aria-current={column.meta.key === current || undefined}
          onClick={() => open(column)}
          className={cn(
            "flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            column.meta.key === current
              ? "bg-accent font-medium text-accent-foreground inset-ring inset-ring-input"
              : "text-muted-foreground",
          )}
        >
          {column.icon}
          <span className="max-w-40 truncate">{column.meta.label}</span>
          <span className="text-xs tabular-nums">{column.count}</span>
        </button>
      ))}
    </div>
  );
}
