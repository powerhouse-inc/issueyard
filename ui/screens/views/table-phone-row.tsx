// What a table row holds on a phone (06 "Table"): the title on a line of its
// own, below it what the view shows of the rest, and the people at the end.
import { Checkbox } from "../../components/ui/checkbox.js";
import type { IssueRow } from "../../lib/index-api.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import {
  Avatars,
  DuePill,
  IssueStatusIcon,
  LabelPill,
  Pill,
  PriorityMark,
  RowAgentMark,
  rowLabels,
} from "./issue-bits.js";
import type { Property } from "./model/display.js";
import { viewerClock } from "./model/query.js";
import { issueKey, rowSessions } from "./model/workspace.js";
import { Hits } from "./search/hits.js";
import { NestToggle } from "./tree/nested.js";
import { useStillView, type Selection } from "./view-context.js";

export const PHONE_ROW = 60;

export function PhoneRowContent(props: {
  row: IssueRow;
  nested?: boolean;
  selected: boolean;
  /** Something is selected, here or elsewhere. */
  selecting: boolean;
  onToggle: Selection["toggle"];
}) {
  const view = useStillView();
  const { row, nested } = props;
  const { data } = view;
  const { properties } = view.display.table;
  const shows = (property: Property) => properties.includes(property);
  const { today } = viewerClock();
  const [label, ...more] = shows("labels") ? rowLabels(row, data) : [];
  return (
    <div
      className={cn(
        "flex h-full w-full min-w-0 items-center gap-3 px-3",
        nested && "ps-9",
      )}
    >
      {props.selecting && (
        <span
          className="-ms-3 flex size-10 shrink-0 items-center justify-center"
          onClick={(event) => {
            event.stopPropagation();
            props.onToggle(row.id);
          }}
        >
          <Checkbox
            aria-label={t("views.table.select", { key: issueKey(row, data) })}
            checked={props.selected}
          />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          {!nested && view.tree.nested && row.childCount > 0 && (
            <NestToggle row={row} className="-my-2 -ms-2 p-2" />
          )}
          <IssueStatusIcon row={row} data={data} />
          <Hits text={row.title} query={view.search} className="truncate" />
          {rowSessions(data, row).length > 0 && (
            <span className="ms-auto flex shrink-0">
              <RowAgentMark row={row} data={data} />
            </span>
          )}
        </div>
        <div className="flex h-5 min-w-0 items-center gap-2 overflow-hidden ps-5.5 text-xs whitespace-nowrap text-muted-foreground">
          <span className="shrink-0 tabular-nums">{issueKey(row, data)}</span>
          {shows("priority") && <PriorityMark row={row} />}
          {shows("dueDate") && row.dueDate && (
            <DuePill date={row.dueDate} today={today} />
          )}
          {label && <LabelPill label={label} className="min-w-0" />}
          {more.length > 0 && (
            <Pill
              title={more.map((l) => l.name).join(", ")}
              className="shrink-0"
            >
              +{more.length}
            </Pill>
          )}
          {shows("comments") && row.commentCount > 0 && (
            <span className="shrink-0">
              {t("views.card.comments", { count: row.commentCount })}
            </span>
          )}
        </div>
      </div>
      {shows("assignees") && (
        <span className="shrink-0">
          <Avatars row={row} data={data} max={2} />
        </span>
      )}
    </div>
  );
}
