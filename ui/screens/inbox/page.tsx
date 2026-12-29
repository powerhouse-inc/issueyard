import { Check, Clock, Ellipsis, ListFilter, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Failure } from "../../components/failure.js";
import { PersonPicture } from "../../components/person-picture.js";
import { Button } from "../../components/ui/button.js";
import { Checkbox } from "../../components/ui/checkbox.js";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import { explained } from "../../lib/errors.js";
import { paths, useGo } from "../../lib/links.js";
import { useReconnect } from "../../lib/reconnect.js";
import { cn } from "../../lib/utils.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { EmptyState } from "../../shell/empty-state.js";
import { formatDateTime, formatRelative, t } from "../../strings/index.js";
import { planPathSegment } from "../plan/model.js";
import {
  useInboxApi,
  type InboxFilter,
  type InboxItem,
  type NotificationType,
  type NotifierStatus,
} from "./api.js";
import { recordCount, useKnownCounts } from "./counts.js";
import { actorName, field, lineOf } from "./format.js";
import { GroupDetail } from "./group-detail.js";
import {
  groupsOf,
  idsOf,
  unreadOf,
  wakesAt,
  type InboxGroup,
} from "./groups.js";
import { isDefaultFilter, loadInbox, saveInbox } from "./offline-cache.js";
import { NOTIFICATION_TYPE_KEYS } from "./types.js";
import { PromptBanner } from "./prompt-banner.js";
import { SnoozeMenu } from "./snooze-menu.js";

const TYPES = NOTIFICATION_TYPE_KEYS;

/** The item's own page: its issue or plan, or the repository settings of a sync error. */
function pageOf(item: InboxItem, slug: string): string | undefined {
  if (item.issueKey && item.planId)
    return paths.plan(
      slug,
      item.issueKey,
      planPathSegment(item.planNumber, item.planId),
    );
  if (item.issueKey) return paths.issue(slug, item.issueKey);
  if (item.type === "SYNC_ERROR" && item.projectKey)
    return paths.projectSettings(slug, item.projectKey, "repositories");
  return undefined;
}

const isTyping = (target: EventTarget | null) =>
  !!(target as HTMLElement | null)?.closest?.(
    "input, textarea, [contenteditable], [role=dialog]",
  );

/** The inbox page (11 "Inbox", 12 §5.7): one row per issue, and what happened to the selected one. */
export function InboxPage(props: {
  /** `?item=` of the URL. */
  selected: string | undefined;
  onSelect: (id: string | undefined) => void;
  now?: () => Date;
}) {
  const api = useInboxApi();
  const data = useWorkspace();
  const go = useGo();
  const workspaceId = data.workspace.header.id;
  const counts = useKnownCounts()[workspaceId];
  const [filter, setFilter] = useState<InboxFilter>({
    includeRead: true,
    includeSnoozed: false,
  });
  const [rows, setRows] = useState<InboxItem[]>([]);
  const [cursor, setCursor] = useState<{ after: string | null; more: boolean }>(
    { after: null, more: false },
  );
  const [status, setStatus] = useState<
    "loading" | "ready" | ReturnType<typeof explained>
  >("loading");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [fetched, setFetched] = useState<InboxItem[]>([]);
  const [paused, setPaused] = useState<NotifierStatus | null>(null);
  const [offline, setOffline] = useState(false);
  const [snoozing, setSnoozing] = useState(false);
  const anchor = useRef<string | null>(null);
  const now = props.now ?? (() => new Date());
  const source = useMemo(
    () => ({
      members: data.workspace.state.global.members,
      projects: data.projects,
    }),
    [data.workspace, data.projects],
  );

  const me = data.me ?? "";
  const load = useCallback(
    async (after: string | null) => {
      if (!api) return;
      try {
        const page = await api.inbox({
          workspaceId,
          filter,
          first: 50,
          after,
          grouped: true,
        });
        setRows((held) => (after ? [...held, ...page.rows] : page.rows));
        setCursor({ after: page.endCursor, more: page.hasMore });
        setOffline(false);
        setStatus("ready");
        if (!after && isDefaultFilter(filter))
          void saveInbox(me, workspaceId, page, new Date());
      } catch (error) {
        if ((error as { code?: string }).code !== "NETWORK")
          return setStatus(explained(error, t("inbox.error.text")));
        const cached = await loadInbox(me, workspaceId);
        setRows(cached?.rows ?? []);
        setCursor({ after: null, more: false });
        setOffline(true);
        setStatus("ready");
      }
    },
    [api, workspaceId, filter, me],
  );
  const reloadKey = `${counts?.unread}|${counts?.newestCreatedAt}`;
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    void load(null);
  }, [load, reloadKey]);

  const retryLoad = useCallback(() => void load(null), [load]);
  useReconnect(offline, retryLoad);

  const loadStatus = useCallback(async () => {
    if (!api) return;
    try {
      setPaused(await api.status(workspaceId));
    } catch {
      setPaused(null);
    }
  }, [api, workspaceId]);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    void loadStatus();
  }, [loadStatus, reloadKey]);

  const writer = offline ? undefined : api;

  const refreshCount = useCallback(async () => {
    if (api) recordCount(workspaceId, await api.count(workspaceId));
  }, [api, workspaceId]);

  const act = useCallback(
    async (run: () => Promise<unknown>) => {
      try {
        await run();
      } finally {
        await load(null);
        await refreshCount().catch(() => undefined);
      }
    },
    [load, refreshCount],
  );

  const groups = useMemo(() => groupsOf(rows), [rows]);
  const holds = (group: InboxGroup) =>
    group.items.some((item) => item.id === props.selected);
  const listed = groups.find(holds);
  useEffect(() => {
    if (!api || !props.selected || status !== "ready") return;
    if (listed) {
      // Kept for when the filter drops what was just read.
      // oxlint-disable-next-line react/set-state-in-effect
      setFetched(listed.items);
      return;
    }
    let current = true;
    api.group(workspaceId, props.selected).then(
      (found) => current && setFetched(found),
      () => undefined,
    );
    return () => {
      current = false;
    };
    // `rows` changes with each load, which may have changed this group too.
  }, [api, workspaceId, props.selected, status, listed, rows]);
  const fetchedGroups = useMemo(() => groupsOf(fetched), [fetched]);
  const selected = listed ?? fetchedGroups.find(holds);
  const item = selected?.items.find((x) => x.id === props.selected);

  const setRead = useCallback(
    (list: string[], read: boolean) => {
      if (writer && list.length > 0)
        void act(() => writer.setRead(workspaceId, list, read));
    },
    [writer, act, workspaceId],
  );
  const onRead = useMemo(
    () => (writer ? (list: string[]) => setRead(list, true) : undefined),
    [writer, setRead],
  );

  const chosen = groups.filter((x) => picked.has(x.key));
  /** What an action on `group` covers: the picked rows when it is one of them. */
  const targets = (group: InboxGroup) =>
    picked.has(group.key) ? chosen : [group];
  const markRead = (list: InboxGroup[]) =>
    setRead(list.flatMap(unreadOf), true);
  /** The newest item is enough to call the issue unread again. */
  const markUnread = (list: InboxGroup[]) =>
    setRead(
      list.filter((x) => unreadOf(x).length === 0).map((x) => x.items[0].id),
      false,
    );
  const toggleRead = (group: InboxGroup) =>
    (unreadOf(group).length > 0 ? markRead : markUnread)(targets(group));
  const remove = (list: InboxGroup[]) => {
    if (!writer) return;
    // An issue keeps its key, so it would come back picked.
    setPicked(new Set());
    void act(() => writer.remove(workspaceId, list.flatMap(idsOf)));
  };
  const snooze = (list: InboxGroup[], until: Date | null) =>
    writer &&
    act(() =>
      writer.snooze(
        workspaceId,
        list.flatMap(idsOf),
        until ? until.toISOString() : null,
      ),
    );

  const click = (group: InboxGroup, event: React.MouseEvent) => {
    if (event.metaKey || event.ctrlKey) {
      const next = new Set(picked);
      if (next.has(group.key)) next.delete(group.key);
      else next.add(group.key);
      setPicked(next);
      anchor.current = group.key;
    } else if (event.shiftKey && anchor.current) {
      const a = groups.findIndex((x) => x.key === anchor.current);
      const b = groups.indexOf(group);
      setPicked(
        new Set(
          groups.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.key),
        ),
      );
    } else {
      setPicked(new Set());
      anchor.current = group.key;
      props.onSelect(group.items[0].id);
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTyping(event.target) || event.altKey) return;
      const at = groups.findIndex(holds);
      const move = (to: number) => {
        const group = groups[Math.min(Math.max(to, 0), groups.length - 1)];
        if (group && !holds(group)) props.onSelect(group.items[0].id);
        event.preventDefault();
      };
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
        setPicked(new Set(groups.map((x) => x.key)));
        event.preventDefault();
      } else if (event.metaKey || event.ctrlKey) return;
      else if (event.key === "j" || event.key === "ArrowDown") move(at + 1);
      else if (event.key === "k" || event.key === "ArrowUp") move(at - 1);
      else if (selected && event.key === "u") toggleRead(selected);
      else if (selected && event.key === "Backspace") remove(targets(selected));
      else if (selected && !offline && event.key === "h") {
        setSnoozing(true);
        event.preventDefault();
      } else if (
        item &&
        event.key === "Enter" &&
        !(event.target as HTMLElement | null)?.closest?.("button, a")
      ) {
        const page = pageOf(item, data.slug);
        if (page) go(page);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const toggleType = (type: NotificationType) => {
    const types = filter.types ?? [];
    const next = types.includes(type)
      ? types.filter((x) => x !== type)
      : [...types, type];
    setFilter({ ...filter, types: next.length ? next : undefined });
  };
  const multi = data.projects.length > 1;
  const unread =
    counts?.unread ?? groups.filter((x) => unreadOf(x).length > 0).length;

  return (
    <div data-slot="inbox-page" className="flex h-full min-h-0 flex-col">
      {paused?.paused && (
        <div
          data-slot="notifier-paused"
          className="border-b bg-muted px-3 py-2"
        >
          <Failure
            size="row"
            title={t("inbox.paused.title")}
            text={t("inbox.paused.text", { count: paused.count })}
            details={
              paused.error
                ? [
                    [t("failure.error"), paused.error],
                    [t("failure.time"), paused.at && formatDateTime(paused.at)],
                  ]
                : undefined
            }
            action={
              <Button
                size="xs"
                variant="outline"
                className="ms-5.5"
                disabled={offline}
                onClick={() =>
                  writer &&
                  void act(async () => {
                    await writer.retry(workspaceId);
                    await loadStatus();
                  })
                }
              >
                {t("inbox.paused.retry")}
              </Button>
            }
          />
        </div>
      )}
      {offline && (
        <p
          role="status"
          data-slot="inbox-offline"
          className="border-b bg-muted px-3 py-2 text-sm"
        >
          {t("inbox.offline")}
        </p>
      )}
      <PromptBanner />
      <div className="@container/inbox flex min-h-0 flex-1">
        <section
          aria-label={t("inbox.title")}
          className={cn(
            "flex min-h-0 w-full flex-col border-e md:@2xl/inbox:w-80 md:@5xl/inbox:w-96",
            selected && "max-md:hidden @max-2xl/inbox:hidden",
          )}
        >
          <header className="flex items-center gap-2 border-b px-3 py-2">
            <h1 className="flex-1 text-sm font-semibold">
              {t("inbox.title")}{" "}
              <span data-slot="inbox-unread" className="text-muted-foreground">
                {t("inbox.toolbar.unread", { count: unread })}
              </span>
            </h1>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("inbox.filter")}
                >
                  <ListFilter />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>{t("inbox.filter.type")}</DropdownMenuLabel>
                {TYPES.map((type) => (
                  <DropdownMenuCheckboxItem
                    key={type}
                    checked={filter.types?.includes(type) ?? false}
                    onSelect={(e) => {
                      e.preventDefault();
                      toggleType(type);
                    }}
                  >
                    {t(`notification.type.${type}`)}
                  </DropdownMenuCheckboxItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuCheckboxItem
                  checked={filter.includeRead}
                  onCheckedChange={(v) =>
                    setFilter({ ...filter, includeRead: !!v })
                  }
                >
                  {t("inbox.filter.showRead")}
                </DropdownMenuCheckboxItem>
                <DropdownMenuCheckboxItem
                  checked={filter.includeSnoozed}
                  onCheckedChange={(v) =>
                    setFilter({ ...filter, includeSnoozed: !!v })
                  }
                >
                  {t("inbox.filter.showSnoozed")}
                </DropdownMenuCheckboxItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("inbox.more")}
                >
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  disabled={offline}
                  onSelect={() =>
                    writer &&
                    void act(() => writer.markAllRead(workspaceId, filter))
                  }
                >
                  {t("inbox.markAllRead")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={offline}
                  onSelect={() =>
                    writer &&
                    void act(() => writer.removeWhere(workspaceId, "READ"))
                  }
                >
                  {t("inbox.deleteRead")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={offline}
                  onSelect={() =>
                    writer &&
                    void act(() =>
                      writer.removeWhere(workspaceId, "COMPLETED_ISSUES"),
                    )
                  }
                >
                  {t("inbox.deleteCompleted")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </header>
          {chosen.length > 0 && !offline && (
            <div
              role="toolbar"
              className="flex items-center gap-1 border-b px-3 py-1 text-sm"
            >
              <span className="flex-1">
                {t("inbox.bulk.selected", { count: chosen.length })}
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => markRead(chosen)}
              >
                {t("inbox.action.markRead")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => markUnread(chosen)}
              >
                {t("inbox.action.markUnread")}
              </Button>
              <SnoozeMenu
                now={now}
                onSnooze={(until) => void snooze(chosen, until)}
              >
                <Button size="sm" variant="ghost">
                  {t("inbox.action.snooze")}
                </Button>
              </SnoozeMenu>
              <Button size="sm" variant="ghost" onClick={() => remove(chosen)}>
                {t("inbox.action.delete")}
              </Button>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto" role="list">
            {status === "loading" && (
              <p className="p-4 text-sm text-muted-foreground">
                {t("inbox.loading")}
              </p>
            )}
            {typeof status === "object" && (
              <div className="p-4">
                <Failure
                  title={t("inbox.error")}
                  {...status}
                  action={
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void load(null)}
                    >
                      {t("inbox.retry")}
                    </Button>
                  }
                />
              </div>
            )}
            {status === "ready" && rows.length === 0 && (
              <EmptyState
                art={offline ? "offline" : "done"}
                title={offline ? t("inbox.offline.none") : t("inbox.empty")}
                description={offline ? "" : t("inbox.empty.body")}
              />
            )}
            {groups.map((group) => (
              <Row
                key={group.key}
                group={group}
                selected={holds(group)}
                picked={picked.has(group.key)}
                source={source}
                project={multi ? group.items[0].projectKey : null}
                readOnly={offline}
                now={now()}
                onClick={(e) => click(group, e)}
                onRead={() => toggleRead(group)}
                onSnooze={(until) => void snooze(targets(group), until)}
                onDelete={() => remove(targets(group))}
                clock={now}
              />
            ))}
            {cursor.more && (
              <Button
                variant="ghost"
                className="w-full"
                onClick={() => void load(cursor.after)}
              >
                {t("inbox.loading")}
              </Button>
            )}
          </div>
        </section>
        <section
          data-slot="inbox-detail"
          className={cn(
            "@container/pane min-w-0 flex-1 overflow-y-auto",
            !selected && "max-md:hidden @max-2xl/inbox:hidden",
          )}
        >
          {selected && item ? (
            <div className="flex h-full flex-col">
              <div className="flex shrink-0 items-center justify-between border-b px-3 py-1">
                <Button
                  variant="ghost"
                  size="sm"
                  className="md:@2xl/inbox:invisible"
                  onClick={() => props.onSelect(undefined)}
                >
                  {t("inbox.back")}
                </Button>
                <SnoozeMenu
                  now={now}
                  open={snoozing}
                  onOpenChange={setSnoozing}
                  onSnooze={(until) => void snooze(targets(selected), until)}
                >
                  <Button variant="ghost" size="sm" disabled={offline}>
                    <Clock aria-hidden /> {t("inbox.action.snooze")}
                  </Button>
                </SnoozeMenu>
              </div>
              <GroupDetail
                key={selected.key}
                group={selected}
                item={item}
                source={source}
                now={now()}
                onSelect={props.onSelect}
                onRead={onRead}
              />
            </div>
          ) : rows.length > 0 ? (
            <EmptyState
              art="mail"
              size="md"
              title={t("inbox.select.empty")}
              description=""
            />
          ) : (
            <p className="p-8 text-center text-sm text-muted-foreground">
              {t("inbox.select.empty")}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

/** An issue: its newest change, and how many are new, or how many there are. */
function Row(props: {
  group: InboxGroup;
  selected: boolean;
  picked: boolean;
  source: Parameters<typeof lineOf>[1];
  project: string | null;
  now: Date;
  clock: () => Date;
  onClick: (event: React.MouseEvent) => void;
  onRead: () => void;
  onSnooze: (until: Date | null) => void;
  onDelete: () => void;
  readOnly: boolean;
}) {
  const { group } = props;
  const item = group.items[0];
  const fresh = unreadOf(group).length;
  const unread = fresh > 0;
  const wakes = wakesAt(group, props.now);
  const actor = actorName(item, props.source).actor;
  return (
    <div
      role="listitem"
      data-item={item.id}
      data-unread={unread || undefined}
      aria-selected={props.selected}
      onClick={props.onClick}
      className={cn(
        "group flex cursor-pointer items-start gap-2 border-b px-3 py-2 text-sm",
        props.selected && "bg-accent",
        props.picked && "bg-accent/60",
        !unread && "text-muted-foreground",
      )}
    >
      <Checkbox
        aria-label={item.id}
        className="sr-only"
        checked={props.picked}
        tabIndex={-1}
      />
      {item.actor.kind === "HUMAN" && item.actor.address ? (
        <PersonPicture seed={item.actor.address} size={24} className="mt-0.5" />
      ) : (
        <span
          aria-hidden
          className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs"
        >
          {actor.slice(0, 1).toUpperCase()}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">
          {item.issueKey
            ? `${item.issueKey} ${item.issueTitle ?? ""}`
            : field(item.payload, "repository") || item.issueTitle || ""}
          {item.issueArchived && (
            <span className="ms-2 text-xs text-muted-foreground">
              {t("inbox.row.archived")}
            </span>
          )}
        </p>
        <p className="truncate text-muted-foreground">
          {lineOf(item, props.source)}
        </p>
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          {props.project && (
            <span className="rounded bg-muted px-1">{props.project}</span>
          )}
          {wakes ? (
            <span>
              <Clock aria-hidden className="inline size-3" />{" "}
              {t("inbox.row.snoozedUntil", {
                time: formatRelative(wakes, props.now),
              })}
            </span>
          ) : (
            <span>{formatRelative(new Date(item.createdAt), props.now)}</span>
          )}
          {group.items.length > 1 && (
            <span data-slot="inbox-row-changes" className="tabular-nums">
              {unread
                ? t("inbox.row.new", { count: fresh })
                : t("inbox.row.changes", { count: group.items.length })}
            </span>
          )}
        </p>
      </div>
      {unread && (
        <span
          role="img"
          aria-label={t("inbox.row.unread")}
          className="mt-1.5 size-2 shrink-0 rounded-full bg-primary"
        />
      )}
      <div
        className="hidden shrink-0 gap-0.5 group-hover:flex"
        onClick={(e) => e.stopPropagation()}
      >
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={
            unread ? t("inbox.action.markRead") : t("inbox.action.markUnread")
          }
          disabled={props.readOnly}
          onClick={props.onRead}
        >
          <Check />
        </Button>
        <SnoozeMenu now={props.clock} onSnooze={props.onSnooze}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("inbox.action.snooze")}
            disabled={props.readOnly}
          >
            <Clock />
          </Button>
        </SnoozeMenu>
        {wakes && (
          <Button
            variant="ghost"
            size="sm"
            disabled={props.readOnly}
            onClick={() => props.onSnooze(null)}
          >
            {t("inbox.action.unsnooze")}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("inbox.action.delete")}
          disabled={props.readOnly}
          onClick={props.onDelete}
        >
          <Trash2 />
        </Button>
      </div>
    </div>
  );
}
