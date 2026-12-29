import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "../../lib/utils.js";
import { formatDateTime, formatRelative, t } from "../../strings/index.js";
import type { InboxItem } from "./api.js";
import { InboxDetail } from "./detail.js";
import { lineOf, type NameSource } from "./format.js";
import { unreadOf, type InboxGroup } from "./groups.js";

function subscribe(listener: () => void) {
  window.addEventListener("focus", listener);
  window.addEventListener("blur", listener);
  document.addEventListener("visibilitychange", listener);
  return () => {
    window.removeEventListener("focus", listener);
    window.removeEventListener("blur", listener);
    document.removeEventListener("visibilitychange", listener);
  };
}

/** Whether the person is at this window, as the desktop notifications judge it. */
const useAttending = () =>
  useSyncExternalStore(
    subscribe,
    () => document.visibilityState !== "hidden" && document.hasFocus(),
    () => false,
  );

/**
 * An opened group (11 "Inbox"): what happened, newest first, over the page it
 * is about. Opening reads all of it, and so does each change that arrives
 * while the person is looking. What was unread stays marked New until they
 * leave; an item they mark unread again stays unread. Render it with the
 * group's key.
 */
export function GroupDetail(props: {
  group: InboxGroup;
  /** The item the page below shows. */
  item: InboxItem;
  source: NameSource;
  now: Date;
  onSelect: (id: string) => void;
  /** Undefined while the owner can't be reached. */
  onRead: ((ids: string[]) => void) | undefined;
}) {
  const { group, item, onRead } = props;
  const attending = useAttending();
  const seen = useRef<Set<string> | null>(null);
  const [news, setNews] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!onRead || (seen.current && !attending)) return;
    const held = seen.current ?? new Set<string>();
    const unread = unreadOf(group).filter((id) => !held.has(id));
    seen.current = new Set([...held, ...group.items.map((x) => x.id)]);
    if (unread.length === 0) return;
    // oxlint-disable-next-line react/set-state-in-effect
    setNews((old) => new Set([...old, ...unread]));
    onRead(unread);
  }, [group, attending, onRead]);

  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    list.current
      ?.querySelector("[aria-current]")
      ?.scrollIntoView({ block: "nearest" });
  }, [item.id]);

  const pane = useRef<HTMLDivElement>(null);
  const toTop = !item.commentId;
  useEffect(() => {
    if (toTop) pane.current?.scrollTo?.({ top: 0 });
  }, [item.id, toTop]);

  return (
    <>
      {group.items.length > 1 && (
        <section
          data-slot="inbox-changes"
          aria-label={t("inbox.row.changes", { count: group.items.length })}
          className="shrink-0 border-b py-2"
        >
          <div className="mx-auto w-full max-w-3xl px-4 @lg/pane:px-8">
            <h2 className="pb-1 text-xs font-medium text-muted-foreground">
              {t("inbox.row.changes", { count: group.items.length })}
            </h2>
            {/* Half a line shows at the end, so it is clear that the list scrolls. */}
            <ol
              ref={list}
              className="-mx-2 max-h-28 overflow-y-auto @lg/pane:max-h-44!"
            >
              {group.items.map((change) => (
                <Change
                  key={change.id}
                  item={change}
                  isNew={!change.readAt || news.has(change.id)}
                  current={change.id === item.id}
                  source={props.source}
                  now={props.now}
                  onClick={() => props.onSelect(change.id)}
                />
              ))}
            </ol>
          </div>
        </section>
      )}
      <div ref={pane} className="min-h-0 flex-1 overflow-y-auto">
        <InboxDetail item={item} />
      </div>
    </>
  );
}

function Change(props: {
  item: InboxItem;
  isNew: boolean;
  current: boolean;
  source: NameSource;
  now: Date;
  onClick: () => void;
}) {
  const { item } = props;
  const at = new Date(item.createdAt);
  return (
    <li>
      <button
        type="button"
        data-change={item.id}
        data-new={props.isNew || undefined}
        aria-current={props.current || undefined}
        onClick={props.onClick}
        className={cn(
          "flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1 text-start text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset",
          props.current && "bg-accent",
          !props.isNew && "text-muted-foreground",
        )}
      >
        <span className="flex w-2 shrink-0">
          {props.isNew && (
            <span
              role="img"
              aria-label={t("inbox.changes.new")}
              className="size-2 rounded-full bg-primary"
            />
          )}
        </span>
        <span className="min-w-0 flex-1 truncate">
          {lineOf(item, props.source)}
        </span>
        <time
          dateTime={item.createdAt}
          title={formatDateTime(at)}
          className="shrink-0 text-xs text-muted-foreground tabular-nums"
        >
          {formatRelative(at, props.now)}
        </time>
      </button>
    </li>
  );
}
