// Completes a browser's copy of a drive. A Switchboard sends each change
// once: what a browser said it has and then lost (`processors/save-synced.ts`)
// doesn't come again, and an issue stays away or half there for good. So the
// app compares the revisions of the drive's documents with the Switchboard's
// once, soon after it opens, and loads what is missing. The index tells which
// documents are behind; what it can't see is compared once a day.
import {
  ambientRenownTokenProvider,
  DriveCollectionId,
  getPHStore,
} from "@powerhousedao/reactor-browser";
import type { Operation, PHDocument, Signature } from "document-model";
import { errorCode, IndexApiError } from "./index-api.js";
import { indexGraphql, type IndexGraphql } from "./index-graphql.js";
import {
  hasArrived,
  ROLE_ROSTERS,
  WORKSPACE_TYPE,
  type WorkspaceDocument,
} from "./workspace.js";

type Revisions = Readonly<Record<string, number | undefined>>;

type Remote = {
  meta: { name: string; collectionId: { equals(other: unknown): boolean } };
  channel: {
    config?: { url?: unknown };
    inbox: { items: readonly unknown[] };
    outbox: { items: readonly { documentId: string }[] };
    getConnectionState(): { state: string; receivingPages?: boolean };
  };
};

type Page<T> = { results: T[]; next?: () => Promise<Page<T>> };

/** What this needs of Connect's reactor, `getPHStore().reactorClientModule`. */
export type SyncedReactor = {
  client: {
    get(id: string): Promise<{
      header: { revision: Revisions; documentType: string };
      state: unknown;
    }>;
    getOperations(
      id: string,
      view: { branch: string; scopes: string[] },
    ): Promise<Page<Operation>>;
    waitForJob(id: string): Promise<{ status: string }>;
  };
  reactor: {
    load(
      id: string,
      branch: string,
      operations: Operation[],
      signal: undefined,
      meta: { sourceRemote: string },
    ): Promise<{ id: string }>;
  };
  reactorModule?: { syncModule?: { syncManager?: { list(): Remote[] } } };
};

/** Sends one query to the Switchboard that the drive syncs with and returns its `data`. */
export type Ask = <T>(
  query: string,
  variables: Record<string, unknown>,
) => Promise<T>;

const BRANCH = "main";
const PAGE = 200;

type Listed = {
  id: string;
  revisionsList: { scope: string; revision: number }[];
};

const byScope = (list: Listed["revisionsList"]): Revisions =>
  Object.fromEntries(list.map(({ scope, revision }) => [scope, revision]));

export const MISSED_CHANGES_OPERATIONS = {
  indexHeads: `query IndexHeads($driveId: PHID!) {
    indexHeads(driveId: $driveId) {
      drive { scope revision }
      documents { id headOperationIndex }
    }
  }`,
};

/**
 * What the index says the drive and its documents have, the drive first.
 * Undefined from a Switchboard whose Issueyard is too old to say it.
 */
async function headsThere(
  index: IndexGraphql,
  driveId: string,
): Promise<Map<string, Revisions> | undefined> {
  try {
    const { indexHeads } = await index<{
      indexHeads: {
        drive: Listed["revisionsList"];
        documents: { id: string; headOperationIndex: number }[];
      };
    }>(MISSED_CHANGES_OPERATIONS.indexHeads, { driveId });
    const found = new Map([[driveId, byScope(indexHeads.drive)]]);
    for (const { id, headOperationIndex } of indexHeads.documents)
      found.set(id, { global: headOperationIndex + 1 });
    return found;
  } catch (error) {
    if (
      error instanceof IndexApiError &&
      error.message.includes('Cannot query field "indexHeads"')
    )
      return undefined;
    throw error;
  }
}

/** All revisions of one document on the Switchboard: none of one that is gone or closed to the person. */
const revisionsOf = (ask: Ask, id: string): Promise<Revisions> =>
  ask<{ document: { document: Listed } | null }>(
    `query IssueyardDocumentRevisions($id: String!) {
      document(idOrSlug: $id) {
        document { id revisionsList { scope revision } }
      }
    }`,
    { id },
  ).then(
    ({ document }) => byScope(document?.document.revisionsList ?? []),
    (error: unknown) => {
      if (["NOT_FOUND", "FORBIDDEN"].includes(errorCode(error))) return {};
      throw error;
    },
  );

/** The revisions of the drive and its documents on the Switchboard, the drive's first. */
async function revisionsThere(
  ask: Ask,
  driveId: string,
): Promise<Map<string, Revisions>> {
  const found = new Map<string, Revisions>();
  const add = (listed: Listed) =>
    found.set(listed.id, byScope(listed.revisionsList));
  let cursor: string | null = null;
  do {
    const answer: {
      document?: { document: Listed } | null;
      findDocuments: {
        items: Listed[];
        hasNextPage: boolean;
        cursor: string | null;
      };
    } = await ask(
      `query IssueyardRevisions($drive: String!, $paging: PagingInput, $first: Boolean!) {
        document(idOrSlug: $drive) @include(if: $first) {
          document { id revisionsList { scope revision } }
        }
        findDocuments(search: { parentId: $drive }, paging: $paging) {
          items { id revisionsList { scope revision } }
          hasNextPage cursor
        }
      }`,
      { drive: driveId, paging: { limit: PAGE, cursor }, first: !cursor },
    );
    if (answer.document) add(answer.document.document);
    answer.findDocuments.items.forEach(add);
    cursor = answer.findDocuments.hasNextPage
      ? answer.findDocuments.cursor
      : null;
  } while (cursor);
  return found;
}

type Sent = Omit<Operation, "action" | "error" | "deniedReason"> & {
  error?: string | null;
  deniedReason?: string | null;
  action: Omit<Operation["action"], "context"> & {
    context?: {
      signer?: { signatures?: (string | Signature)[] } | null;
    } | null;
  };
};

/** A signature travels as its five parts in one text. */
const signature = (sent: string | Signature): Signature => {
  if (typeof sent !== "string") return sent;
  const parts = sent.split(", ");
  return Array.from({ length: 5 }, (_, i) => parts[i] ?? "") as Signature;
};

/** The operation as a sync hands it to the reactor: what is null was never there. */
export function received(sent: Sent): Operation {
  const { error, deniedReason, action, ...rest } = sent;
  const { context, ...what } = action;
  const signer = context?.signer;
  return {
    ...rest,
    ...(error == null ? {} : { error }),
    ...(deniedReason == null ? {} : { deniedReason }),
    action: {
      ...what,
      ...(context
        ? {
            context: signer
              ? {
                  ...context,
                  signer: {
                    ...signer,
                    signatures: (signer.signatures ?? []).map(signature),
                  },
                }
              : {},
          }
        : {}),
    },
  } as Operation;
}

/** One scope of a document's changes as the Switchboard has them. */
async function operationsThere(
  ask: Ask,
  id: string,
  scope: string,
): Promise<Operation[]> {
  const all: Operation[] = [];
  let cursor: string | null = null;
  do {
    const {
      documentOperations: page,
    }: {
      documentOperations: {
        items: Sent[];
        hasNextPage: boolean;
        cursor: string | null;
      };
    } = await ask(
      `query IssueyardMissedChanges($filter: OperationsFilterInput!, $paging: PagingInput) {
        documentOperations(filter: $filter, paging: $paging) {
          items {
            index timestampUtcMs hash skip error deniedReason id
            action {
              id type timestampUtcMs input scope
              context {
                signer {
                  user { address networkId chainId }
                  app { name key }
                  signatures
                }
              }
            }
          }
          hasNextPage cursor
        }
      }`,
      {
        filter: { documentIdOrSlug: id, branch: BRANCH, scopes: [scope] },
        paging: { limit: PAGE, cursor },
      },
    );
    all.push(...page.items.map(received));
    cursor = page.hasNextPage ? page.cursor : null;
  } while (cursor);
  return all;
}

/** The ids of the actions this browser has in one scope of a document. */
async function actionsHere(
  client: SyncedReactor["client"],
  id: string,
  scope: string,
): Promise<Set<string>> {
  const known = new Set<string>();
  let page: Page<Operation> | undefined = await client
    .getOperations(id, { branch: BRANCH, scopes: [scope] })
    .catch(() => undefined);
  while (page) {
    for (const { action } of page.results) known.add(action.id);
    page = await page.next?.();
  }
  return known;
}

const breath = () => new Promise<void>((done) => setTimeout(done));

/** What this browser has of a document, by scope: nothing of one that isn't here. */
const revisionsHere = (
  client: SyncedReactor["client"],
  id: string,
): Promise<Revisions> =>
  client.get(id).then(
    (document) => document.header.revision,
    () => ({}),
  );

/** The scopes in which `here` has less than `there`, a document's creation first. */
const behind = (here: Revisions, there: Revisions): string[] =>
  Object.keys(there)
    .filter((scope) => (here[scope] ?? 0) < (there[scope] ?? 0))
    .sort((a, b) => Number(b === "document") - Number(a === "document"));

/** Those of `there` that this browser has less of, with what it has. */
async function lateOnes(
  client: SyncedReactor["client"],
  there: ReadonlyMap<string, Revisions>,
  ids: Iterable<string>,
): Promise<Map<string, Revisions>> {
  const late = new Map<string, Revisions>();
  for (const id of ids) {
    const here = await revisionsHere(client, id);
    if (behind(here, there.get(id) ?? {}).length > 0) late.set(id, here);
    // The database answers on the page's thread: let the page go on in between.
    await breath();
  }
  return late;
}

/**
 * Whether a roster that gives a role isn't here. The app stays closed without
 * them, and the index doesn't know them.
 */
async function lacksRoster(
  client: SyncedReactor["client"],
  heads: ReadonlyMap<string, Revisions>,
): Promise<boolean> {
  const here = (id: string) =>
    client.get(id).then(
      (document) => document as PHDocument,
      () => undefined,
    );
  // After the drive the index names its workspace, if it has one.
  const [, first] = heads.keys();
  const workspace = first ? await here(first) : undefined;
  if (workspace?.header.documentType !== WORKSPACE_TYPE) return false;
  if (!hasArrived(workspace)) return true;
  const { rosters } = (workspace as WorkspaceDocument).state.global;
  for (const name of ROLE_ROSTERS) {
    const roster = await here(rosters[name]);
    if (!roster || !hasArrived(roster)) return true;
  }
  return false;
}

/**
 * Loads the changes of a drive that its Switchboard has and this browser
 * lacks, and returns how many those were. What the sync is only now bringing
 * is left to it: while anything still arrives between two looks, with a
 * `pause` between them, this waits. With `heads` it looks only at what the
 * index knows, and asks for the revisions of those that are behind. Without,
 * it remembers whether this browser had everything.
 */
export async function loadMissedChanges(options: {
  driveId: string;
  remote: Remote;
  reactor: Pick<SyncedReactor, "client" | "reactor">;
  ask: Ask;
  heads?: ReadonlyMap<string, Revisions>;
  pause: () => Promise<void>;
}): Promise<number> {
  const { driveId, remote, ask, heads } = options;
  const { client, reactor } = options.reactor;
  const there = heads ?? (await revisionsThere(ask, driveId));
  let late = await lateOnes(client, there, there.keys());
  const atFirst = late.size;
  for (let before = ""; late.size > 0;) {
    const now = JSON.stringify([...late]);
    if (now === before) break;
    before = now;
    await options.pause();
    late = await lateOnes(client, there, late.keys());
  }
  let loaded = 0;
  // What only now arrived may not be on the disk yet: the next page load tells.
  let whole = late.size === atFirst;
  for (const [id, here] of late) {
    // The Switchboard answers with the newer state once it has these.
    if (remote.channel.outbox.items.some((item) => item.documentId === id)) {
      whole = false;
      continue;
    }
    const all =
      heads && id !== driveId ? await revisionsOf(ask, id) : there.get(id);
    for (const scope of behind(here, all ?? {})) {
      const known = await actionsHere(client, id, scope);
      const missing = (await operationsThere(ask, id, scope)).filter(
        ({ action }) => !known.has(action.id),
      );
      if (missing.length === 0) continue;
      whole = false;
      // As the sync does it: the name keeps them from being sent back.
      const job = await reactor.load(id, BRANCH, missing, undefined, {
        sourceRemote: remote.meta.name,
      });
      const { status } = await client.waitForJob(job.id);
      if (status === "FAILED") break;
      loaded += missing.length;
    }
  }
  if (!heads) rememberCompared(driveId, whole);
  return loaded;
}

function askAt(url: string): Ask {
  return async <T>(query: string, variables: Record<string, unknown>) => {
    const token = await ambientRenownTokenProvider();
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ query, variables }),
    });
    const { data, errors } = (await response.json()) as {
      data?: T;
      errors?: { message: string; extensions?: { code?: string } }[];
    };
    if (errors?.length || !data)
      throw new IndexApiError(
        errors?.[0]?.extensions?.code ?? "UNKNOWN",
        errors?.[0]?.message ?? `HTTP ${response.status}`,
      );
    return data;
  };
}

/** How long the sync gets to bring everything itself, before and between the looks. */
export const SETTLE_MS = 4000;

const dayKey = (driveId: string) => `issueyard:compared:${driveId}`;
const today = () => new Date().toISOString().slice(0, 10);

/** Whether this browser compared all revisions of the drive today and had everything. */
function comparedToday(driveId: string): boolean {
  try {
    return localStorage.getItem(dayKey(driveId)) === today();
  } catch {
    return false;
  }
}

function rememberCompared(driveId: string, whole: boolean) {
  try {
    localStorage.setItem(dayKey(driveId), whole ? today() : "");
  } catch {
    // Without storage the next page load compares them again.
  }
}

/** The drives that were compared since the page loaded. */
const compared = new Set<string>();

/** Whether the Switchboard has answered and nothing of it waits to be applied. */
function isAtRest({ channel }: Remote): boolean {
  const { state, receivingPages } = channel.getConnectionState();
  return (
    state === "connected" && !receivingPages && channel.inbox.items.length === 0
  );
}

/** Compares the drive once, when its sync has come to rest. Returns how to stop waiting for that. */
export function completeDrive(driveId: string): () => void {
  if (compared.has(driveId)) return () => undefined;
  const collection = DriveCollectionId.forDrive(driveId);
  const look = () => {
    const reactor = getPHStore()?.reactorClientModule as
      | SyncedReactor
      | undefined;
    const remote = reactor?.reactorModule?.syncModule?.syncManager
      ?.list()
      .find((entry) => entry.meta.collectionId.equals(collection));
    const url = remote?.channel.config?.url;
    if (
      !reactor ||
      !remote ||
      typeof url !== "string" ||
      document.visibilityState === "hidden" ||
      !isAtRest(remote)
    )
      return;
    clearInterval(timer);
    compared.add(driveId);
    const complete = async () => {
      const options = {
        driveId,
        remote,
        reactor,
        ask: askAt(url),
        pause: () => new Promise<void>((done) => setTimeout(done, SETTLE_MS)),
      };
      const index = indexGraphql({
        origin: new URL(url).origin,
        token: ambientRenownTokenProvider,
      });
      const heads = await headsThere(index, driveId);
      if (heads) await loadMissedChanges({ ...options, heads });
      if (
        heads &&
        comparedToday(driveId) &&
        !(await lacksRoster(reactor.client, heads))
      )
        return;
      await loadMissedChanges(options);
    };
    // The next time the app opens it looks again.
    void complete().catch(() => compared.delete(driveId));
  };
  const timer = setInterval(look, SETTLE_MS);
  return () => clearInterval(timer);
}
