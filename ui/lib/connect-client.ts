/**
 * Connect as a mere client (`connect.instance.reactorClient: "remote"`): no
 * reactor and no copy of a drive in the page. Connect's hooks then read and
 * write on one Switchboard. This file is the same in every app of workOS.
 */
import {
  getPHStore,
  invalidateDriveNodes,
  refreshDrive,
} from "@powerhousedao/reactor-browser";

/** What this reads of Connect's store. */
export interface ConnectView {
  reactorClient?: unknown;
  reactorClientModule?: unknown;
  defaultDrivesUrl?: unknown;
}

const view = () => getPHStore() as ConnectView | undefined;

/** Whether this Connect keeps no copies. Another host's own client says no. */
export function connectIsClient(connect = view()): boolean {
  if (!connect?.reactorClient || connect.reactorClientModule) return false;
  // Only the client of this mode has it.
  const { describeRouting } = connect.reactorClient as {
    describeRouting?: unknown;
  };
  return typeof describeRouting === "function";
}

/**
 * The one Switchboard such a Connect works on: that of its first default
 * drive, `<server>/d/<slug>`. Connect's own list of servers is filled by its
 * sync, so it is empty here. Undefined in any other Connect.
 */
export function serverWithoutCopies(connect = view()): string | undefined {
  const url = connect?.defaultDrivesUrl;
  if (!connectIsClient(connect) || typeof url !== "string") return undefined;
  if (!URL.canParse(url)) return undefined;
  const { origin, pathname } = new URL(url);
  const prefix = /^(.*)\/d\/[^/]+\/?$/.exec(pathname)?.[1];
  return prefix === undefined ? undefined : `${origin}${prefix}`;
}

/** Connect's live connection is asked for again this often. */
export const RENEW_MS = 30_000;
/** What is on the screen is compared with the server at least this often. */
export const COMPARE_MS = 60_000;
const MOST_AT_ONCE = 50;

type Live = { subscribe?: (search: object, on: () => void) => () => void };
type Cache = {
  documents?: Map<string, Promise<unknown> & { value?: Held }>;
  get: (id: string, refetch?: boolean) => Promise<unknown>;
};
type Held = {
  header?: {
    id: string;
    documentType: string;
    revision?: Record<string, number>;
  };
};
type Revisions = { scope: string; revision: number }[];
export type Ask = (
  query: string,
  variables: Record<string, string>,
) => Promise<
  Record<string, { document?: { revisionsList?: Revisions } } | null>
>;

/** Asks the Switchboard as the person who is signed in. */
const askServer: Ask = async (query, variables) => {
  const server = serverWithoutCopies();
  if (server === undefined) return {};
  const renown = getPHStore()?.renown as
    | {
        user?: unknown;
        getBearerToken?: (o: { expiresIn: number }) => Promise<string>;
      }
    | undefined;
  const token =
    renown?.user && (await renown.getBearerToken?.({ expiresIn: 60 }));
  const answer = await fetch(`${server}/graphql`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ query, variables }),
  });
  const { data } = (await answer.json()) as { data?: Awaited<ReturnType<Ask>> };
  return data ?? {};
};

/** Which of these documents the server has a newer version of. */
export async function changedSince(held: Held[], ask: Ask): Promise<Held[]> {
  const changed: Held[] = [];
  for (let from = 0; from < held.length; from += MOST_AT_ONCE) {
    const some = held.slice(from, from + MOST_AT_ONCE);
    const names = some.map((_, i) => `$i${i}: String!`).join(", ");
    const asks = some.map(
      (_, i) =>
        `d${i}: document(idOrSlug: $i${i}) { document { revisionsList { scope revision } } }`,
    );
    const answers = await ask(
      `query WhatIsNewer(${names}) { ${asks.join(" ")} }`,
      Object.fromEntries(some.map((one, i) => [`i${i}`, one.header!.id])),
    );
    some.forEach((one, i) => {
      const there = answers[`d${i}`]?.document?.revisionsList;
      const here = one.header!.revision ?? {};
      if (there?.some((r) => r.revision > (here[r.scope] ?? 0)))
        changed.push(one);
    });
  }
  return changed;
}

/** Loads anew what changed while the live connection was gone. */
export async function catchUp(ask: Ask = askServer): Promise<void> {
  const store = getPHStore() as
    | (ConnectView & {
        documentCache?: Cache;
        drives?: Held[];
        selectedDriveId?: string;
      })
    | undefined;
  if (!store?.reactorClient || !connectIsClient(store)) return;
  const drive = store.drives?.find(
    (d) => d.header?.id === store.selectedDriveId,
  );
  const cached = [...(store.documentCache?.documents?.values() ?? [])].flatMap(
    ({ value }) => (value?.header?.id ? [value] : []),
  );
  const changed = await changedSince(
    [...(drive ? [drive] : []), ...cached],
    ask,
  );
  await Promise.allSettled(
    changed.map(async (one) => {
      const { id } = one.header!;
      if (one === drive) {
        await refreshDrive(store.reactorClient as never, id);
        invalidateDriveNodes(id);
      } else await store.documentCache?.get(id, true);
    }),
  );
}

const RUNNING = Symbol.for("workos.connect-client");
type Page = { [RUNNING]?: { users: number; stop: () => void } };

/**
 * Keeps an open app fresh in this mode. Connect's live connection gives up
 * after half a minute without the server and says nothing, and what changed
 * in the meantime is never sent again: a phone that slept shows old data.
 *
 * Call it when the app opens, and what it returns when the app closes. Apps
 * share one per page. It rests while nobody sees the page, and does nothing
 * in a Connect that keeps copies: there the sync catches up.
 */
export function keepFresh(ask?: Ask): () => void {
  const page = globalThis as Page;
  if (!page[RUNNING]) {
    if (typeof document === "undefined" || !connectIsClient()) return () => {};
    page[RUNNING] = { users: 0, stop: start(ask) };
  }
  const running = page[RUNNING];
  running.users++;
  let mine = true;
  return () => {
    if (!mine) return;
    mine = false;
    if (--running.users > 0) return;
    running.stop();
    delete page[RUNNING];
  };
}

function start(ask?: Ask): () => void {
  let release: (() => void) | undefined;
  let compared = Date.now();
  let busy = false;
  const renew = () => {
    // A new subscriber is what makes Connect open a connection that died.
    const client = getPHStore()?.reactorClient as Live | undefined;
    const next = client?.subscribe?.({}, () => {});
    release?.();
    release = next;
  };
  const compare = () => {
    if (busy) return;
    busy = true;
    compared = Date.now();
    catchUp(ask)
      .catch(() => undefined) // The next look tries again.
      .finally(() => (busy = false));
  };
  const look = () => {
    if (document.hidden) return;
    renew();
    compare();
  };
  const timer = setInterval(() => {
    if (document.hidden) return;
    renew();
    if (Date.now() - compared >= COMPARE_MS) compare();
  }, RENEW_MS);
  renew();
  document.addEventListener("visibilitychange", look);
  window.addEventListener("online", look);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", look);
    window.removeEventListener("online", look);
    release?.();
  };
}
