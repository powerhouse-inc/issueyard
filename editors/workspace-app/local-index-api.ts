/**
 * The index API of a drive that exists only in this browser. It runs the
 * functions the Switchboard's subgraph runs (`subgraphs/issueyard/`), over
 * the tables `processors/in-browser.ts` keeps here.
 */
import { getPHStore } from "@powerhousedao/reactor-browser";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { lookupNumber } from "../../processors/allocator/index.js";
import { browserHost } from "../../processors/in-browser.js";
import {
  fullTextAvailable,
  indexErrors,
  IssueIndex,
  onIndexChanged,
} from "../../processors/issue-index/index.js";
import * as admin from "../../subgraphs/issueyard/admin.js";
import { openDrive } from "../../subgraphs/issueyard/open-drive.js";
import * as plans from "../../subgraphs/issueyard/plans.js";
import * as queries from "../../subgraphs/issueyard/queries.js";
import { CLIENT_VERSION } from "../../ui/lib/client-gate.js";
import { IndexApiError, type IndexApi } from "../../ui/lib/index-api.js";
import type { IndexGraphql } from "../../ui/lib/index-graphql.js";
import { localIndexGraphql } from "./local-index-graphql.js";

type Mutable = { -readonly [K in keyof IndexApi]?: IndexApi[K] };

/** The error a Switchboard would have answered with. */
function asApiError(error: unknown): unknown {
  const extensions = (
    error as { extensions?: Record<string, unknown> } | undefined
  )?.extensions;
  return typeof extensions?.code === "string"
    ? new IndexApiError(extensions.code, (error as Error).message, extensions)
    : error;
}

export function localIndex(options: {
  db: IRelationalDb;
  /** The signed-in user. */
  address: string;
}): { api: IndexApi; graphql: IndexGraphql } {
  const caller = options.address.toLowerCase();
  const index = IssueIndex.query("index", options.db) as queries.IndexReader;
  const context = (): admin.AdminContext => {
    const clients = getPHStore()?.reactorClientModule as unknown as
      | admin.AdminContext["clients"]
      | undefined;
    if (!clients) throw new Error("This browser has no workspace of its own.");
    return {
      caller,
      clients,
      botRead: clients.read,
      permissions: undefined,
      index,
      host: browserHost(),
      url: window.location.origin,
      allowedAccounts: [],
      now: () => new Date(),
      ids: admin.randomIds,
    };
  };
  const scope = (workspaceId: string) =>
    queries.scopeOf(index, workspaceId, caller, () =>
      Promise.resolve({ kind: "all" }),
    );
  const inScope = async <T>(
    workspaceId: string,
    read: (scope: queries.Scope) => Promise<unknown>,
  ) => (await read(await scope(workspaceId))) as T;

  const api: Mutable = {
    account: () => Promise.resolve(null),
    serverInfo: () =>
      Promise.resolve({
        version: CLIENT_VERSION,
        minimumClientVersion: CLIENT_VERSION,
        appKey: browserHost().key,
        trustedTeamMode: true,
        // Nobody else can open the drive, so there is nothing to enforce.
        rolesEnforced: true,
      }),
    openDrive: ({ driveId, displayName }) =>
      openDrive(context(), driveId, () => Promise.resolve(true), displayName),
    createProject: (input) => admin.createProject(context(), input),
    setProjectKey: (input) => admin.setProjectKey(context(), input),
    setHandle: (input) => admin.setHandle(context(), input),
    setMemberName: (input) => admin.setMemberName(context(), input),
    deleteWorkspaceDocument: (input) =>
      admin.deleteWorkspaceDocument(context(), input),
    issueGroups: ({ query, firstPerGroup = 0 }) =>
      inScope(query.workspaceId, (s) =>
        queries.issueGroups(index, s, query as never, firstPerGroup),
      ),
    listIssues: ({ query, ...page }) =>
      inScope(query.workspaceId, (s) =>
        queries.listIssues(index, s, query as never, {
          first: 50,
          ...page,
        }),
      ),
    listIssueIds: ({ query, limit = 5000 }) =>
      inScope(query.workspaceId, (s) =>
        queries.listIssueIds(index, s, query as never, limit),
      ),
    issuesByIds: ({ workspaceId, ids }) =>
      inScope(workspaceId, (s) => queries.issuesByIds(index, s, ids)),
    issueChildren: ({ workspaceId, parentIds, includeArchived = false }) =>
      inScope(workspaceId, (s) =>
        queries.issueChildren(index, s, parentIds, includeArchived),
      ),
    issueRelations: ({ workspaceId, issueIds }) =>
      inScope(workspaceId, (s) => queries.issueRelations(index, s, issueIds)),
    // Here nobody signs for somebody else.
    issueSignedFor: () => Promise.resolve([]),
    issueCounts: ({ workspaceId, projectId }) =>
      inScope(workspaceId, (s) => queries.issueCounts(index, s, projectId)),
    firstSortKey: ({ workspaceId, projectId, statusId }) =>
      inScope(workspaceId, (s) =>
        queries.firstSortKey(index, s, projectId, statusId),
      ),
    resolveRef: ({ workspaceId, ref }) =>
      inScope(workspaceId, (s) =>
        queries.resolveRef(index, s, ref, lookupNumber),
      ),
    searchIssues: ({ workspaceId, ...search }) =>
      inScope(workspaceId, (s) =>
        queries.searchIssues(
          index,
          s,
          { includeArchived: false, first: 20, ...search },
          fullTextAvailable() ? "full-text" : "degraded",
        ),
      ),
    indexStatus: ({ workspaceId }) =>
      inScope(workspaceId, async (s) =>
        queries.indexStatus(index, s, undefined, (await indexErrors())[0]),
      ),
    planRevisions: ({ workspaceId, ...rest }) =>
      inScope(workspaceId, (s) =>
        plans.planRevisions(index, s, {
          withBody: false,
          first: 20,
          ...rest,
        }),
      ),
    planActivity: ({ workspaceId, ...rest }) =>
      inScope(workspaceId, (s) =>
        plans.planActivity(index, s, { first: 50, ...rest }),
      ),
    watchChanges: ({ workspaceId }, onBatch) => {
      let stopped = false;
      let cursor: string | undefined;
      let running = Promise.resolve();
      const pass = () => {
        running = running
          .then(async () => {
            if (stopped) return;
            const s = await scope(workspaceId);
            cursor ??= await queries.newestCursor(index, s);
            const batch = await queries.changesAfter(index, s, cursor);
            cursor = batch.cursor;
            if (!stopped && (batch.reset || batch.changes.length > 0))
              onBatch(batch as never);
          })
          .catch(() => undefined);
      };
      const stop = onIndexChanged(pass);
      pass();
      return () => {
        stopped = true;
        stop();
      };
    },
  };
  // What only a server does, such as invites and devices, says so.
  const whole = new Proxy(api, {
    get(target, name: keyof IndexApi) {
      const method = target[name] as ((input: never) => unknown) | undefined;
      if (name === "watchChanges") return method;
      return async (input: never) => {
        if (!method)
          throw new IndexApiError(
            "NOT_AVAILABLE",
            "A workspace that is only in this browser doesn't have this.",
          );
        try {
          return await method(input);
        } catch (error) {
          throw asApiError(error);
        }
      };
    },
  }) as IndexApi;
  return { api: whole, graphql: localIndexGraphql({ index, scope }) };
}
