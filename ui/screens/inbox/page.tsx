import {
  ArrowLeft,
  Check,
  Clock,
  Ellipsis,
  ListFilter,
  Mail,
  Trash2,
} from "lucide-react";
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
import { AppLink, paths, useGo } from "../../lib/links.js";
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

/** What an item is about, in words: the issue's title, else the repository. */
const titleOf = (item: InboxItem) =>
  (!item.issueKey && field(item.payload, "repository")) ||
  item.issueTitle ||
  "";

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
  const listPane = useRef<HTMLElement>(null);
  const newestLoad = useRef(0);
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
      // Deleting an item opens the next one, so two loads can run at once: the
      // older answer mustn't bring back what the newer one no longer holds.
      const turn = after ? newestLoad.current : ++newestLoad.current;
      try {
        const page = await api.inbox({
          workspaceId,
          filter,
          first: 50,
          after,
          grouped: true,
        });
        if (turn !== newestLoad.current) return;
        setRows((held) => (after ? [...held, ...page.rows] : page.rows));
        setCursor({ after: page.endCursor, more: page.hasMore });
        setOffline(false);
        setStatus("ready");
        if (!after && isDefaultFilter(filter))
          void saveInbox(me, workspaceId, page, new Date());
      } catch (error) {
        if (turn !== newestLoad.current) return;
        if ((error as { code?: string }).code !== "NETWORK")
          return setStatus(explained(error, t("inbox.error.text")));
        const cached = await loadInbox(me, workspaceId);
        if (turn !== newestLoad.current) return;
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
  /** Marks the open row unread and leaves it. Its own reading may still be on the way. */
  const leaveUnread = (group: InboxGroup) => {
    setRead(
      targets(group).map((x) => x.items[0].id),
      false,
    );
    props.onSelect(undefined);
  };
  /** The row to open once `list` is gone: the one below the open row, else the one above. */
  const nextAfter = (list: InboxGroup[]) => {
    const at = groups.findIndex(holds);
    const stays = (x: InboxGroup) => !list.some((gone) => gone.key === x.key);
    return (
      groups.slice(at + 1).find(stays) ?? groups.slice(0, at).findLast(stays)
    );
  };
  const remove = (list: InboxGroup[]) => {
    if (!writer) return;
    // An issue keeps its key, so it would come back picked.
    setPicked(new Set());
    if (list.some(holds)) {
      // On a phone the open item takes the list's place, so go back to it.
      const listHidden =
        !!listPane.current &&
        getComputedStyle(listPane.current).display === "none";
      props.onSelect(listHidden ? undefined : nextAfter(list)?.items[0].id);
    }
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
      // Each delete opens the next item, so a key held down would empty the list.
      else if (selected && event.key === "Backspace" && !event.repeat)
        remove(targets(selected));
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
      {/* On a phone the opened item has the whole screen. */}
      <div className={cn(selected && "max-md:hidden")}>
        <PromptBanner />
      </div>
      <div className="@container/inbox flex min-h-0 flex-1">
        <section
          ref={listPane}
          aria-label={t("inbox.title")}
          className={cn(
            "flex min-h-0 w-full flex-col border-e md:@2xl/inbox:w-80 md:@5xl/inbox:w-96",
            selected && "max-md:hidden @max-2xl/inbox:hidden",
          )}
        >
          <header className="flex items-center gap-2 border-b px-3 py-2">
            <h1 className="flex-1 text-sm font-semibold">
              {/* The app's header shows the name. */}
              <span className="sr-only">{t("inbox.title")}</span>{" "}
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
              <div
                data-slot="inbox-bar"
                className="flex shrink-0 items-center gap-1 border-b px-3 py-1 max-md:px-1"
              >
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="max-md:size-10 md:@2xl/inbox:hidden"
                  aria-label={t("inbox.back")}
                  title={t("inbox.back")}
                  onClick={() => props.onSelect(undefined)}
                >
                  <ArrowLeft />
                </Button>
                <div className="flex min-w-0 flex-1">
                  <Subject item={item} href={pageOf(item, data.slug)} />
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="max-md:size-10"
                  aria-label={t("inbox.action.markUnread")}
                  title={t("inbox.action.markUnread")}
                  disabled={offline}
                  onClick={() => leaveUnread(selected)}
                >
                  <Mail />
                </Button>
                <SnoozeMenu
                  now={now}
                  open={snoozing}
                  onOpenChange={setSnoozing}
                  onSnooze={(until) => void snooze(targets(selected), until)}
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    className="max-md:size-10"
                    title={t("inbox.action.snooze")}
                    disabled={offline}
                  >
                    <Clock aria-hidden />
                    <span className="max-md:sr-only">
                      {t("inbox.action.snooze")}
                    </span>
                  </Button>
                </SnoozeMenu>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="max-md:size-10"
                  aria-label={t("inbox.action.delete")}
                  title={t("inbox.action.delete")}
                  disabled={offline}
                  onClick={() => remove(targets(selected))}
                >
                  <Trash2 />
                </Button>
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

/** Which issue is open, by number and title, or which repository; it leads to its page. */
function Subject(props: { item: InboxItem; href: string | undefined }) {
  const { item, href } = props;
  const title = titleOf(item);
  const words = (
    <>
      {item.issueKey && (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {item.issueKey}
        </span>
      )}
      <span className="truncate text-sm font-medium">{title}</span>
    </>
  );
  const className = "flex min-h-8 min-w-0 items-center gap-2 px-1";
  if (!href) return <p className={className}>{words}</p>;
  return (
    <AppLink
      href={href}
      title={title}
      className={cn(
        className,
        "rounded-sm hover:underline pointer-coarse:min-h-10",
      )}
    >
      {words}
    </AppLink>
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
        // The actions over the row's end need the same colour, and an opaque one.
        "group relative flex cursor-pointer items-start gap-2 border-b bg-(--row) px-3 py-2 text-sm [--row:var(--background)]",
        props.selected && "[--row:var(--accent)]",
        props.picked &&
          "[--row:color-mix(in_oklab,var(--accent)_60%,var(--background))]",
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
        <div className="flex items-center gap-2">
          <p className="truncate font-medium">
            {item.issueKey && `${item.issueKey} `}
            {titleOf(item)}
          </p>
          {item.issueArchived && (
            <span className="shrink-0 text-xs text-muted-foreground">
              {t("inbox.row.archived")}
            </span>
          )}
          {props.project && !item.issueKey && (
            <span className="shrink-0 rounded bg-muted px-1 text-xs text-muted-foreground">
              {props.project}
            </span>
          )}
          <Time at={new Date(item.createdAt)} wakes={wakes} now={props.now} />
        </div>
        <div className="flex items-center gap-2 text-muted-foreground">
          <p className="min-w-0 flex-1 truncate">
            {lineOf(item, props.source)}
          </p>
          {group.items.length > 1 && (
            <span
              data-slot="inbox-row-changes"
              className="shrink-0 text-xs tabular-nums"
            >
              {unread
                ? t("inbox.row.new", { count: fresh })
                : t("inbox.row.changes", { count: group.items.length })}
            </span>
          )}
          {unread && (
            <span
              role="img"
              aria-label={t("inbox.row.unread")}
              className="size-2 shrink-0 rounded-full bg-primary"
            />
          )}
        </div>
      </div>
      {/* Transparent, not hidden, until hover or focus, so that Tab gets here.
          Without hover the bar above the opened item has these actions. */}
      <div
        data-slot="inbox-row-actions"
        className="pointer-events-none absolute inset-y-0 end-0 flex items-center gap-0.5 bg-[linear-gradient(to_right,transparent,var(--row)_2rem)] ps-8 pe-2 opacity-0 group-hover:pointer-events-auto! group-hover:opacity-100! has-focus-visible:pointer-events-auto! has-focus-visible:opacity-100! has-data-[state=open]:pointer-events-auto! has-data-[state=open]:opacity-100! [@media(hover:none)]:hidden!"
        onClick={(e) => e.stopPropagation()}
      >
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={
            unread ? t("inbox.action.markRead") : t("inbox.action.markUnread")
          }
          title={
            unread ? t("inbox.action.markRead") : t("inbox.action.markUnread")
          }
          disabled={props.readOnly}
          onClick={props.onRead}
        >
          {unread ? <Check /> : <Mail />}
        </Button>
        <SnoozeMenu now={props.clock} onSnooze={props.onSnooze}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("inbox.action.snooze")}
            title={t("inbox.action.snooze")}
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
          title={t("inbox.action.delete")}
          disabled={props.readOnly}
          onClick={props.onDelete}
        >
          <Trash2 />
        </Button>
      </div>
    </div>
  );
}

/** When it happened, or, for a snoozed row, a clock and when it comes back. */
function Time(props: { at: Date; wakes: Date | null; now: Date }) {
  const { wakes } = props;
  const at = wakes ?? props.at;
  const full = formatDateTime(at);
  return (
    <time
      dateTime={at.toISOString()}
      title={wakes ? t("inbox.row.snoozedUntil", { time: full }) : full}
      className="ms-auto flex shrink-0 items-center gap-1 text-xs text-muted-foreground tabular-nums"
    >
      {wakes && (
        <Clock
          role="img"
          aria-label={t("inbox.row.snoozed")}
          className="size-3"
        />
      )}
      {formatRelative(at, props.now)}
    </time>
  );
}
