// Issueyard's own client: it reads and writes on the drive's Switchboard, not
// in the copy this browser keeps. Every change is signed here, by the person,
// as in Connect's own client.
import {
  ambientRenownSigner,
  ambientRenownTokenProvider,
  DocumentCache,
  GraphQLReactorClient,
  markLocalDriveWrite,
  OperationRejectedError,
  type GraphQLReactorClientOptions,
  type WriteHandle,
} from "@powerhousedao/reactor-browser";
import {
  creationActions,
  generateId,
  type Action,
  type PHDocument,
} from "document-model";
import { documentModels } from "../../document-models/document-models.js";
import type { Ask } from "./connect-client.js";
import { HeldDocuments } from "./held-documents.js";
import { IndexApiError } from "./index-api.js";
import type { DriveClient } from "./open-client.js";
import { signedIn } from "./person.js";
import { predicted } from "./predicted.js";
import { sendChange } from "./send-change.js";
import { stayFresh } from "./stay-fresh.js";
import { answerOf, isUnreachable } from "./unreachable.js";
import { isChildEdge } from "./workspace.js";

type Subscribe = DriveClient["subscribe"];
type OnEvent = Parameters<Subscribe>[1];
type ChangeEvent = Parameters<OnEvent>[0];

/** The kind of drive Connect makes. It lists its documents in its own state. */
const DOCUMENT_DRIVE = "powerhouse/document-drive";
/** So that a drive is listed in one request. The default is 100. */
const EDGES_AT_ONCE = 1000;
/** A request without an answer for this long counts as one that didn't arrive. */
const REQUEST_TIMEOUT_MS = 30_000;

export type ServerClient = DriveClient & {
  /** Holds what Connect's document hooks show. */
  cache: DocumentCache;
  /** Forgets everything it read, and sends nothing more. */
  end(): void;
};

export function serverClient(options: {
  /** The Switchboard's address. */
  server: string;
  /** Who reads and writes, lowercase. */
  person: string;
  enforcesPolicies: () => Promise<boolean>;
  /** The type of a drive Connect lists, or undefined for one it doesn't. */
  driveType: (driveId: string) => string | undefined;
  /** For tests. */
  connection?: Pick<
    GraphQLReactorClientOptions,
    "fetch" | "signer" | "tokenProvider"
  > & { signedIn: () => string | undefined };
}): ServerClient {
  const { connection } = options;
  const who = connection?.signedIn ?? signedIn;
  let ended = false;
  // A change waits here for its turn. If somebody else signs in meanwhile,
  // their key must not sign it, nor their token read for the one before.
  const assertSamePerson = () => {
    if (ended || who() !== options.person)
      throw new Error("Somebody else is signed in now.");
  };
  const server = new GraphQLReactorClient({
    url: `${options.server}/graphql`,
    // The index's feed says what changed (`change-feed.ts`): one connection
    // for the page is enough, and this one gives up without a word.
    realtime: false,
    documentModels,
    requestTimeoutMs: REQUEST_TIMEOUT_MS,
    fetch: connection?.fetch,
    tokenProvider: () => {
      assertSamePerson();
      return (connection?.tokenProvider ?? ambientRenownTokenProvider)();
    },
    signer: () => signer(),
  });

  const listeners = new Set<{
    search: Parameters<Subscribe>[0];
    on: OnEvent;
  }>();
  const subscribe: Subscribe = (search, on) => {
    const listener = { search, on };
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  /** Tells those that follow the client. The cache is told by `onShown`. */
  const tell = (type: "created" | "updated", document?: PHDocument) => {
    for (const { search, on } of [...listeners])
      if (!search.type || search.type === document?.header.documentType)
        on({
          type: type as ChangeEvent["type"],
          documents: document ? [document] : [],
        });
  };

  let forCache: OnEvent | undefined;
  const signer = () => {
    assertSamePerson();
    const by = connection?.signer ?? ambientRenownSigner;
    return typeof by === "function" ? by() : by;
  };
  const predict = (document: PHDocument, actions: readonly Action[]) => {
    const { user, app } = signer() ?? {};
    return predicted(document, actions, user && app && { user, app });
  };
  const held = new HeldDocuments(
    server,
    (_search, on) => {
      forCache = on;
      return () => (forCache = undefined);
    },
    predict,
  );
  const cache = new DocumentCache(held.reader);
  held.onShown = (document, confirmed) => {
    const type = "updated" as ChangeEvent["type"];
    // Told of a change, the cache also reads the document's history again.
    if (confirmed) forCache?.({ type, documents: [document] });
    else cache.get(document.header.id, true).catch(() => undefined);
    tell("updated", document);
  };

  /** The last change of each document that isn't settled yet. */
  const turns = new Map<string, Promise<unknown>>();
  /**
   * Shows a change at once, and sends it when the ones before it are settled:
   * they arrive in the order they were made, and each is judged alone.
   */
  const execute = async (
    documentId: string,
    branch: string,
    actions: Action[],
  ): Promise<WriteHandle> => {
    assertSamePerson();
    const settle = held.expect(documentId, actions);
    const send = async () => {
      assertSamePerson();
      const since = held.answered(documentId)?.header.revision;
      const change = { documentId, branch, actions, since };
      const asked = held.asking();
      const { receipt, document } = await sendChange(server, change);
      // Without the document the one here is as near as it gets.
      const before = held.answered(documentId);
      const after = document ?? (before && predict(before, actions));
      settle(after, document && asked);
      return settled(receipt, () => after ?? server.get(documentId));
    };
    const turn = (turns.get(documentId) ?? Promise.resolve()).then(send);
    const done = turn.then(
      () => undefined,
      () => {
        settle();
        // What went wrong may come from something that isn't known here yet.
        if (held.shown(documentId))
          held.refresh([documentId]).then(
            (relist) => relist && tell("created"),
            () => undefined,
          );
      },
    );
    turns.set(documentId, done);
    try {
      return await turn;
    } catch (error) {
      await done;
      throw asFailure(error);
    } finally {
      if (turns.get(documentId) === done) turns.delete(documentId);
    }
  };

  /** What was just read, with the changes on top that are still on their way. */
  const taken = <T extends PHDocument>(document: T, asked: number): T => {
    held.take(document, asked);
    return (held.shown(document.header.id) as T | undefined) ?? document;
  };
  const get: DriveClient["get"] = async <T extends PHDocument>(id: string) => {
    const asked = held.asking();
    return taken(await server.get<T>(id), asked);
  };
  const getMany: DriveClient["getMany"] = async <T extends PHDocument>(
    ids: string[],
  ) => {
    const asked = held.asking();
    const documents = await server.getMany<T>(ids);
    return documents.map((document) => taken(document, asked));
  };
  const find: DriveClient["find"] = async (search, view, paging, signal) => {
    const asked = held.asking();
    const page = await server.find(search, view, paging, signal);
    // Held, so that it is kept fresh: the account is found this way.
    for (const document of page.results) held.take(document, asked);
    return page;
  };
  const getOperations = server.getOperations.bind(server);

  /** The documents each drive listed. */
  const listed = new Map<string, string[]>();
  /** The drives that were followed once, and not since. */
  const left = new Set<string>();
  const ask: Ask = async (query, variables) => {
    try {
      return await server.request(query, variables);
    } catch (error) {
      // The others are answered when the Switchboard withholds one.
      const data = answerOf(error)?.data;
      if (!data) throw error;
      return data as Awaited<ReturnType<Ask>>;
    }
  };

  /** Makes a document, then gives it its place in the drive and its first change. */
  const makeIn = async (
    driveId: string,
    document: PHDocument,
    first: Action[],
    parentFolder?: string,
  ) => {
    assertSamePerson();
    try {
      const { id: documentId, name, documentType } = document.header;
      const listed =
        options.driveType(driveId) ??
        (await server.get(driveId)).header.documentType;
      const isDocumentDrive = listed === DOCUMENT_DRIVE;
      const created = creationActions(
        document,
        document.header.protocolVersions ?? {},
      );
      const place = isDocumentDrive
        ? action("ADD_FILE", "global", {
            id: documentId,
            name: name || documentId,
            documentType,
            parentFolder,
          })
        : link(driveId, documentId, "drive/child", {
            kind: "file",
            parentFolderId: parentFolder ?? null,
            documentType,
          });
      // `create` with the drive as parent does it all, but then the Switchboard
      // makes the document and the person signs nothing. These are the steps of
      // the reactor's own `drives.addFile`, and a batch that makes a document
      // may hold nothing else.
      const made = await server.executeBatch({
        jobs: [
          {
            key: "document",
            documentId,
            scope: "document",
            branch: "main",
            actions: isDocumentDrive
              ? [...created, link(driveId, documentId, "child")]
              : created,
            dependsOn: [],
          },
        ],
      });
      const { jobs } = await server.executeBatch({
        jobs: [
          {
            key: "place",
            documentId: driveId,
            scope: place.scope,
            branch: "main",
            actions: [place],
            dependsOn: [],
          },
          ...(first.length > 0
            ? [
                {
                  key: "first",
                  documentId,
                  scope: "global",
                  branch: "main",
                  actions: first,
                  dependsOn: ["place"],
                },
              ]
            : []),
        ],
      });
      const [refused] = refusals(driveId, [place], jobs.place);
      if (refused) throw refused;
      const job = jobs.first ?? made.jobs.document;
      return { job, token: job.consistencyToken, documentId, branch: "main" };
    } catch (error) {
      throw asFailure(error);
    }
  };
  const addFile: DriveClient["write"]["drives"]["addFile"] = async (
    driveId,
    document,
    parentFolder,
  ) => {
    const receipt = await makeIn(driveId, document, [], parentFolder);
    return {
      jobId: receipt.job.id,
      documentId: receipt.documentId,
      branch: receipt.branch,
      written: Promise.resolve(receipt),
      readable: Promise.resolve(receipt),
      document: <T extends PHDocument>() => get<T>(receipt.documentId),
    };
  };

  const client: ServerClient = {
    cache,
    get,
    getMany,
    find,
    getOperations,
    subscribe,
    read: {
      get,
      getMany,
      find,
      getOperations,
      subscribe,
      // The client has it, but its read half doesn't.
      newDocument: server.newDocument.bind(server),
    },
    makeIn,
    write: {
      execute,
      drives: {
        addFile,
        moveNode: (driveId, srcFolder, targetParentFolder) =>
          execute(driveId, "main", [
            action("MOVE_NODE", "global", { srcFolder, targetParentFolder }),
          ]),
      },
    },
    async filesOf(driveId, again) {
      const edges = [];
      let page = await server.getOutgoingRelationshipEdges(
        driveId,
        undefined,
        undefined,
        { cursor: "0", limit: EDGES_AT_ONCE },
      );
      for (;;) {
        edges.push(...page.results);
        if (!page.next) break;
        page = await page.next();
      }
      const ids = [
        ...new Set(edges.filter(isChildEdge).map((edge) => edge.targetId)),
      ];
      const documents = await held.present(ids, again);
      listed.set(driveId, ids);
      return documents
        .map(({ header: { id, documentType } }) => ({
          id,
          name: id,
          kind: "file",
          documentType,
        }))
        .sort((a, b) => (a.id < b.id ? -1 : 1));
    },
    enforcesPolicies: options.enforcesPolicies,
    stayFresh(driveId, api, workspaceId) {
      const stop = stayFresh({
        api,
        workspaceId,
        held,
        ids: () => {
          const others = new Set(
            [...listed].flatMap(([id, ids]) => (id === driveId ? [] : ids)),
          );
          return held.ids().filter((id) => !others.has(id));
        },
        ask,
        relist: () => tell("created"),
        missed: left.delete(driveId),
      });
      return () => {
        left.add(driveId);
        stop();
      };
    },
    async addDocument(driveId, name, documentType, parentFolder) {
      const document = await server.newDocument(documentType);
      document.header.name = name;
      markLocalDriveWrite(driveId);
      const { id } = document.header;
      const added = await addFile(driveId, document, parentFolder);
      tell("created", await added.document());
      return {
        id,
        name,
        documentType,
        parentFolder: parentFolder ?? null,
        kind: "file",
      };
    },
    dispatchTo: (documentId) => (actionOrActions, onErrors, onSuccess) => {
      const actions = [actionOrActions].flat() as Action[];
      execute(documentId, "main", actions)
        .then(async (handle) => {
          const { job } = await handle.readable;
          const rejected = refusals(documentId, actions, job);
          const document = await handle.document();
          if (rejected.length > 0) onErrors?.(rejected);
          onSuccess?.(document as never, { rejected });
        })
        // Connect's own dispatch says nothing when a change can't be sent.
        .catch((error: unknown) =>
          onErrors?.([
            error instanceof Error ? error : new Error(String(error)),
          ]),
        );
    },
    end() {
      ended = true;
      const deleted = "deleted" as ChangeEvent["type"];
      // The cache has no other way to let go of a document.
      for (const childId of held.end())
        forCache?.({ type: deleted, documents: [], context: { childId } });
      cache.dispose();
      listeners.clear();
    },
  };
  return client;
}

const action = (type: string, scope: string, input: unknown): Action => ({
  id: generateId(),
  type,
  scope,
  timestampUtcMs: new Date().toISOString(),
  input,
});

const link = (
  sourceId: string,
  targetId: string,
  relationshipType: string,
  metadata?: object,
) =>
  action("ADD_RELATIONSHIP", "document", {
    sourceId,
    targetId,
    relationshipType,
    metadata,
  });

/** Which of `actions` the document refused, and why. */
function refusals(
  documentId: string,
  actions: readonly Action[],
  { result }: Pick<Awaited<WriteHandle["readable"]>["job"], "result">,
) {
  const typeOf = new Map(actions.map((one) => [one.id, one.type]));
  return (result?.actions ?? []).flatMap((one) => {
    const type = typeOf.get(one.actionId) ?? "";
    return OperationRejectedError.fromResult(documentId, type, one) ?? [];
  });
}

/**
 * A handle of a write that is done, with the document it led to. Its revision
 * is the one right after the write, though somebody else's change may be in the
 * document already: Undo has to see that it isn't the last one any more.
 */
function settled(
  receipt: Awaited<WriteHandle["readable"]>,
  read: () => PHDocument | Promise<PHDocument>,
): WriteHandle {
  const after = async <T extends PHDocument>() => {
    const document = (await read()) as T;
    const revision = { ...document.header.revision };
    for (const { scope, index } of receipt.job.result?.actions ?? [])
      revision[scope] = index + 1;
    return { ...document, header: { ...document.header, revision } };
  };
  return {
    jobId: receipt.job.id,
    documentId: receipt.documentId,
    branch: receipt.branch,
    written: Promise.resolve(receipt),
    readable: Promise.resolve(receipt),
    document: after,
  };
}

/** The error of a write, with the words the app has for a lost connection. */
const asFailure = (error: unknown) =>
  isUnreachable(error)
    ? new IndexApiError("NETWORK", "The Switchboard can't be reached.")
    : error;
