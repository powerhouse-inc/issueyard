// What every part of an open view reads: the workspace, scope, effective
// display, the loaded list, the selection and the actions on issues.
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { IssueRow } from "../../lib/index-api.js";
import type { IssueList } from "./data/use-issue-list.js";
import type { Display, Layout, ListLayout } from "./model/display.js";
import type { FilterSet, MatchContext } from "./model/filters.js";
import type { BulkChange, EditPlan } from "./model/edits.js";
import type { Scope } from "./model/groups.js";
import type { LoadedGroup } from "./model/compose.js";
import type { ViewsWorkspace } from "./model/workspace.js";
import type { Tree } from "./tree/use-tree.js";

export type ViewApi = {
  data: ViewsWorkspace;
  scope: Scope;
  /** The board or table machinery's layout; a dated layout runs the board's. */
  layout: ListLayout;
  /** The layout on screen, which the Display panel edits. */
  activeLayout: Layout;
  /** What the client matcher reads besides a row, for overlay rows. */
  match: MatchContext;
  display: Display;
  setDisplay(display: Display): void;
  list: IssueList;
  groups: LoadedGroup[];
  /** Rows in view order, for range selection and arrow keys. */
  order: IssueRow[];
  selection: Selection;
  myIssues: boolean;
  canEdit: boolean;
  openIssue(row: IssueRow, mode?: "default" | "page" | "tab"): void;
  /** The page's fixed set, then the view's effective set. */
  filterSets: readonly FilterSet[];
  /** Runs a plan with overlays, a result toast and one Undo. */
  apply(plan: EditPlan): Promise<void>;
  bulk(rows: readonly IssueRow[], change: BulkChange): Promise<void>;
  /** A selected issue's row: loaded, or fetched by "Select all matching". */
  rowOf(id: string): IssueRow | undefined;
  /** "Select all N matching"; `count` is null when it isn't known. */
  matching: { count: number | null; busy: boolean; selectAll: () => void };
  /** The view's search text, debounced; titles mark its words. */
  search: string;
  /** Nested sub-issues and relation rows of the shown rows. */
  tree: Tree;
  /** Opens the Move to project or Delete dialog for `rows`. */
  issueDialog(kind: "move" | "delete", rows: IssueRow[]): void;
  /** `groupKey` is a group's key, or `<dateField>:<day>` from a calendar day. */
  newIssueIn(groupKey: string): void;
  /** The project a new issue goes to when neither the scope nor a group names one. */
  newIssueProject?: string;
};

/**
 * The view without its selection, which changes with every tap. Cards and rows
 * read this one, and are told whether they are selected: else a tap on one
 * draws them all again.
 */
export type StillView = Omit<ViewApi, "selection">;

const Context = createContext<ViewApi | null>(null);
const StillContext = createContext<StillView | null>(null);

export function ViewProvider(props: {
  /** The same object for as long as nothing in it changes. */
  still: StillView;
  selection: Selection;
  children: ReactNode;
}) {
  const { still, selection } = props;
  const api = useMemo(() => ({ ...still, selection }), [still, selection]);
  return (
    <StillContext.Provider value={still}>
      <Context.Provider value={api}>{props.children}</Context.Provider>
    </StillContext.Provider>
  );
}

export function useView(): ViewApi {
  const api = useContext(Context);
  if (!api) throw new Error("useView needs a ViewProvider");
  return api;
}

export function useStillView(): StillView {
  const still = useContext(StillContext);
  if (!still) throw new Error("useStillView needs a ViewProvider");
  return still;
}

export type Selection = {
  ids: ReadonlySet<string>;
  focused: string | null;
  setFocused: (id: string | null) => void;
  /** ⌘/Ctrl-click toggles, Shift-click selects the range in view order. */
  click: (
    row: IssueRow,
    event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean },
  ) => boolean;
  set: (ids: Iterable<string>) => void;
  toggle: (id: string) => void;
  clear: () => void;
};

export function useSelection(order: readonly IssueRow[]): Selection {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const [focused, setFocused] = useState<string | null>(null);
  const anchor = useRef<string | null>(null);
  const orderRef = useRef(order);
  useLayoutEffect(() => {
    orderRef.current = order;
  });

  const click = useCallback(
    (
      row: IssueRow,
      event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean },
    ) => {
      if (event.shiftKey && anchor.current) {
        const rows = orderRef.current;
        const from = rows.findIndex((r) => r.id === anchor.current);
        const to = rows.findIndex((r) => r.id === row.id);
        if (from !== -1 && to !== -1) {
          const [a, b] = from < to ? [from, to] : [to, from];
          setIds(new Set(rows.slice(a, b + 1).map((r) => r.id)));
          return true;
        }
      }
      if (event.metaKey || event.ctrlKey) {
        anchor.current = row.id;
        setIds((current) => {
          const next = new Set(current);
          if (next.has(row.id)) next.delete(row.id);
          else next.add(row.id);
          return next;
        });
        return true;
      }
      return false;
    },
    [],
  );

  // The same functions for as long as the view is open.
  const change = useMemo(
    () => ({
      setFocused,
      click,
      set: (next: Iterable<string>) => setIds(new Set(next)),
      toggle: (id: string) => {
        anchor.current = id;
        setIds((current) => {
          const next = new Set(current);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        });
      },
      clear: () => setIds(new Set()),
    }),
    [click],
  );
  return useMemo(() => ({ ids, focused, ...change }), [ids, focused, change]);
}
