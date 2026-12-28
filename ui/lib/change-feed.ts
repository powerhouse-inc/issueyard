/**
 * The index's change feed (06 "Live refresh"): one connection for a page,
 * however many of its parts listen, and none for a page nobody looks at.
 */
import { getPHStore } from "@powerhousedao/reactor-browser";
import type { ChangeBatch, IndexStatus } from "./index-api.js";

type FeedOptions = {
  origin: string;
  token: () => Promise<string | undefined>;
  pollMs: number;
  workspaceId: string;
  /** The `indexChanges` subscription. */
  query: string;
  poll: () => Promise<IndexStatus>;
};
type OnBatch = (batch: ChangeBatch) => void;
/** The last change heard of: a connection made later goes on from there. */
type Place = { cursor: string | null };

/** A connection that held this long was a good one. */
const STEADY_MS = 10_000;

/**
 * The `graphql-transport-ws` protocol over one socket, with reconnects and
 * backoff. While the socket is down it polls `indexStatus` while the tab is
 * visible, and reports a changed cursor as a reset batch.
 */
function openFeed(
  options: FeedOptions & { onBatch: OnBatch; place: Place },
): () => void {
  const { place } = options;
  let stopped = false;
  let socket: WebSocket | undefined;
  let backoff = 1000;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let connected = false;
  /** The Switchboard went away, so what was read then may have failed. */
  let away = false;
  /** It answers, but not with a subscription. */
  let refused = false;
  let connectedAt = 0;
  const isBack = (cursor: string) => {
    away = false;
    options.onBatch({ cursor, changes: [], reset: true });
  };

  const schedulePoll = () => {
    if (stopped || connected || pollTimer) return;
    pollTimer = setTimeout(async () => {
      pollTimer = undefined;
      const visible =
        typeof document === "undefined" ||
        document.visibilityState !== "hidden";
      if (visible && !connected) {
        try {
          const status = await options.poll();
          if (stopped) return;
          const missed =
            place.cursor !== null && status.cursor !== place.cursor;
          const wasAway = away;
          if ((away || missed) && !connected) isBack(status.cursor);
          place.cursor = status.cursor;
          // It answers again: the socket needn't wait for its turn.
          if (wasAway && !refused && reconnectTimer) reconnect();
        } catch {
          // Polling again is the retry.
          away = true;
        }
      }
      schedulePoll();
    }, options.pollMs);
  };

  const reconnect = () => {
    clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
    void connect();
  };

  const connect = async () => {
    if (stopped) return;
    refused = false;
    if (typeof WebSocket === "undefined") {
      schedulePoll();
      return;
    }
    const token = await options.token();
    // Nobody is left to close a connection made now.
    if (stopped) return;
    const url = `${options.origin.replace(/^http/, "ws")}/graphql/subscriptions`;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url, "graphql-transport-ws");
    } catch {
      schedulePoll();
      return;
    }
    socket = ws;
    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: "connection_init",
          // reactor-api reads `connectionParams.authorization`, lowercase.
          payload: token ? { authorization: `Bearer ${token}` } : {},
        }),
      );
    };
    ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as {
        type: string;
        payload?: { data?: { indexChanges?: ChangeBatch }; message?: string };
      };
      if (message.type === "connection_ack") {
        connected = true;
        connectedAt = Date.now();
        if (away) isBack(place.cursor ?? "");
        ws.send(
          JSON.stringify({
            id: "index",
            type: "subscribe",
            payload: {
              query: options.query,
              variables: {
                workspaceId: options.workspaceId,
                cursor: place.cursor,
              },
            },
          }),
        );
      } else if (message.type === "next") {
        const batch = message.payload?.data?.indexChanges;
        if (batch) {
          place.cursor = batch.cursor;
          options.onBatch(batch);
        }
      } else if (message.type === "ping") {
        ws.send(JSON.stringify({ type: "pong" }));
      } else if (message.type === "error" || message.type === "complete") {
        refused = true;
        ws.close();
      }
    };
    ws.onclose = () => {
      // Reading again now would fail: everybody does when it is back. A page
      // that never heard of it may have tried already.
      away ||= connected || place.cursor === null;
      // One that is dropped at once each time isn't asked every second.
      if (connected && Date.now() - connectedAt > STEADY_MS) backoff = 1000;
      connected = false;
      socket = undefined;
      if (stopped) return;
      schedulePoll();
      reconnectTimer = setTimeout(reconnect, backoff);
      backoff = Math.min(backoff * 2, 30_000);
    };
  };

  void connect();
  schedulePoll();
  return () => {
    stopped = true;
    clearTimeout(pollTimer);
    clearTimeout(reconnectTimer);
    socket?.close();
  };
}

/** How long a page nobody looks at keeps its connection. */
export const HIDDEN_CLOSE_MS = 30_000;

type Feed = { listeners: Set<{ onBatch: OnBatch }>; close: () => void };

/** The feeds open now, by who asks. */
const feeds = new Map<FeedOptions["token"], Map<string, Feed>>();

/** Who is signed in: all clients of a page ask through one token function. */
const person = () =>
  typeof window === "undefined"
    ? undefined
    : getPHStore()?.renown?.user?.address.toLowerCase();

const isHidden = () =>
  typeof document !== "undefined" && document.visibilityState === "hidden";

/**
 * A feed for as long as somebody listens. While the page is hidden nobody is
 * told: each batch makes every list and widget read again. Shown again, they
 * hear once that something may have changed.
 */
function sharedFeed(options: FeedOptions): Feed {
  const listeners: Feed["listeners"] = new Set();
  const place: Place = { cursor: null };
  let missed = false;
  let closing: ReturnType<typeof setTimeout> | undefined;
  const tell = (batch: ChangeBatch) => {
    for (const { onBatch } of [...listeners]) onBatch(batch);
  };
  const open = () =>
    openFeed({
      ...options,
      place,
      onBatch: (batch) => {
        if (isHidden()) missed ||= batch.reset || batch.changes.length > 0;
        else tell(batch);
      },
    });
  let stop: (() => void) | undefined = open();
  const onVisibility = () => {
    clearTimeout(closing);
    if (isHidden()) {
      closing = setTimeout(() => {
        stop?.();
        stop = undefined;
        missed = true;
      }, HIDDEN_CLOSE_MS);
      return;
    }
    stop ??= open();
    if (!missed) return;
    missed = false;
    tell({ cursor: "", changes: [], reset: true });
  };
  if (typeof document !== "undefined")
    document.addEventListener("visibilitychange", onVisibility);
  if (isHidden()) onVisibility();
  return {
    listeners,
    close: () => {
      clearTimeout(closing);
      stop?.();
      if (typeof document !== "undefined")
        document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}

/** Calls `onBatch` for each batch until the returned function is called. */
export function listenToChanges(
  options: FeedOptions,
  onBatch: OnBatch,
): () => void {
  const key = `${options.origin}\n${options.workspaceId}\n${person() ?? ""}`;
  const mine = feeds.get(options.token) ?? new Map<string, Feed>();
  feeds.set(options.token, mine);
  const feed = mine.get(key) ?? sharedFeed(options);
  mine.set(key, feed);
  const listener = { onBatch };
  feed.listeners.add(listener);
  return () => {
    if (!feed.listeners.delete(listener) || feed.listeners.size > 0) return;
    feed.close();
    mine.delete(key);
    if (mine.size === 0) feeds.delete(options.token);
  };
}
