import type {
  IRelationalDb,
  IProcessorHostModule,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";
import { FirstOnly, inTurn, runRecovery } from "../shared/index.js";
import {
  recovery,
  strictDocumentViewReader,
  WorkspaceDirectory,
  workspaceMoving,
} from "../shared/index.js";
import { IssueIndex } from "../issue-index/index.js";
import type { DB as IndexDB } from "../issue-index/index.js";
import { catchUp } from "./catch-up.js";
import { up } from "./migrations.js";
import { Allocator } from "./processor.js";
import { readSnapshot, recoverIfLost, type DeletedKey } from "./recovery.js";
import type { AllocatorDB } from "./schema.js";
import { AllocatorService, REDISPATCH_AFTER_MS } from "./service.js";
import * as store from "./store.js";

const NAMESPACE = Allocator.getNamespace("");

/**
 * The handle and the service the factory opened, in module scope so the
 * index subgraph's mutations reach them in the same process (Q30).
 */
let opened:
  | Promise<{
      db: IRelationalDb<AllocatorDB>;
      service: AllocatorService;
      /** Settles once the tables hold the counters. */
      ready: Promise<void>;
    }>
  | undefined;
let sweepTimer: ReturnType<typeof setInterval> | undefined;
/** The store `opened` belongs to: a restart in one process brings a new one. */
let openedFor: unknown;

async function allocator() {
  if (!opened)
    throw new Error(
      "The allocator hasn't started on this Switchboard, so it can't reserve or look up numbers.",
    );
  const { db, service, ready } = await opened;
  await ready;
  return { db, service };
}

/** Reserves a project key in a workspace (02 "Functions other code calls"). */
export async function reserveKey(
  workspaceId: string,
  key: string,
  projectId: string,
): Promise<void> {
  const { db } = await allocator();
  await store.reserveKey(db, workspaceId, key, projectId, new Date());
}

/** The project that holds a key; of a restricted one, only for who may know. */
export async function keyHolder(
  workspaceId: string,
  key: string,
): Promise<string | undefined> {
  const { db } = await allocator();
  return store.keyHolder(db, workspaceId, key);
}

export async function releaseKey(
  workspaceId: string,
  projectId: string,
): Promise<void> {
  const { db } = await allocator();
  await store.releaseKey(db, workspaceId, projectId);
}

export async function reserveSlug(
  slug: string,
  workspaceId: string,
): Promise<void> {
  const { db } = await allocator();
  await store.reserveSlug(db, slug, workspaceId, new Date());
}

export async function dropSlug(
  slug: string,
  workspaceId: string,
): Promise<void> {
  const { db } = await allocator();
  await store.dropSlug(db, slug, workspaceId);
}

/** Starts the 30-day hold of a deleted workspace's slug, or of one it gave up. */
export async function releaseSlug(
  slug: string,
  workspaceId: string,
  now: Date = new Date(),
): Promise<void> {
  const { db } = await allocator();
  await store.releaseSlug(db, slug, workspaceId, now);
}

/** Whether a deleted workspace's slug is still held (18 `membershipStatus`). */
export async function slugHeld(
  workspaceId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const { db } = await allocator();
  return store.slugHeld(db, workspaceId, now);
}

export async function reserveNumbers(
  projectId: string,
  issueIds: readonly string[],
): Promise<number[]> {
  const { db } = await allocator();
  const taken = await store.reserveNumbers(db, projectId, issueIds, new Date());
  return taken.map((entry) => entry.number);
}

export async function lookupNumber(projectId: string, number: number) {
  const { db } = await allocator();
  return store.lookupNumber(db, projectId, number);
}

/** **Retry** on a project's "Numbers aren't being assigned" banner. */
export async function retryProject(projectId: string) {
  const { service } = await allocator();
  return service.sweep({ projectId, graceMs: 0 });
}

let hostModule: IProcessorHostModule | undefined;

/**
 * This Switchboard's own key and address (`module.host`), the identity the
 * bot signs with: `createWorkspace` records it in `workspace.switchboard`.
 */
export function hostIdentity():
  | { key: string; address: string | null }
  | undefined {
  // Read at call time: the host signs in after the factory is built.
  const host = hostModule?.host;
  return host ? { key: host.key, address: host.address } : undefined;
}

/** Whether the allocator runs in this process; false on a Switchboard without it. */
export function allocatorStarted(): boolean {
  return opened !== undefined;
}

/** This Switchboard's `issue_keys` rows of deleted issues, when the index has them. */
async function deletedKeys(
  module: IProcessorHostModule,
): Promise<DeletedKey[]> {
  try {
    const index = await module.relationalDb.createNamespace<IndexDB>(
      IssueIndex.getNamespace(""),
    );
    const rows = await index
      .selectFrom("issue_keys")
      .select(["project_id", "number", "issue_id", "assigned_at"])
      .where("state", "=", "DELETED")
      .execute();
    return rows.map((row) => ({
      projectId: row.project_id,
      number: row.number,
      issueId: row.issue_id,
      assignedAt: new Date(row.assigned_at as unknown as string),
    }));
  } catch (error) {
    // The index may not have made its tables yet. Any other failure is tried
    // again: without these rows a deleted issue's number is given out anew.
    if ((error as { code?: string }).code === "42P01") return [];
    throw error;
  }
}

/**
 * Gives the issues of this Switchboard's workspaces that waited through a
 * move their numbers: nothing took one while the workspace was frozen. With
 * `rebuild`, the tables are rebuilt from the documents first, as the new
 * owner does at step 7 of the move (02).
 */
export async function numberWaitingIssues(
  options: { rebuild?: boolean } = {},
): Promise<void> {
  const { db, service } = await allocator();
  const hostKey = hostModule?.host?.key;
  if (!hostModule || !hostKey)
    throw new Error("This Switchboard isn't signed in, so it can't number.");
  const module = hostModule;
  const snapshot = await runRecovery(() =>
    readSnapshot(module.read, hostKey, () => deletedKeys(module)),
  );
  if (options.rebuild)
    await service.dispatchRepairs(
      await store.rebuild(db, snapshot, new Date()),
    );
  await service.numberWaiting(
    snapshot.issues.filter((issue) => issue.number === null),
  );
}

/** Step 8 of the move: the desktop's allocator rows of a workspace the cloud owns now. */
export async function forgetAllocations(
  workspaceId: string,
  projectIds: string[],
  slug: string,
): Promise<void> {
  if (!allocatorStarted()) return;
  const { db } = await allocator();
  await store.forgetWorkspace(db, workspaceId, projectIds, slug);
}

/** Numbers and floors of these projects that no operation shows yet; the move waits for 0 (02 "Moving a workspace"). */
export async function undispatchedAllocations(
  projectIds: string[],
): Promise<number> {
  if (!allocatorStarted()) return 0;
  return store.undispatchedCount((await allocator()).db, projectIds);
}

export const allocatorFactoryBuilder: ProcessorFactoryBuilder = (
  module: IProcessorHostModule,
) => {
  // Strict: a read that fails is tried again, and isn't taken for a project
  // of somebody else.
  const read = strictDocumentViewReader(module);
  const directory = new WorkspaceDirectory(read);
  hostModule = module;
  if (openedFor !== module.relationalDb) {
    openedFor = module.relationalDb;
    opened = undefined;
    clearInterval(sweepTimer);
    sweepTimer = undefined;
  }
  const active = () => openedFor === module.relationalDb;
  opened ??= (async () => {
    const db =
      await module.relationalDb.createNamespace<AllocatorDB>(NAMESPACE);
    const service = new AllocatorService(db, module.dispatch, {
      hostKey: module.host?.key,
      botKeysOfProject: (projectId) => directory.botKeysOfProject(projectId),
      moving: async (projectId) => {
        const workspaceId = await directory.workspaceOfProject(projectId);
        return !!workspaceId && workspaceMoving(workspaceId);
      },
      read,
    });
    await inTurn(NAMESPACE, () => up(db));
    // Before any operation is handled: a lost table would otherwise give a
    // new issue a number another issue carries (02 "Recovery"). Only the
    // numbers wait for it, not the server, and it is tried until it works.
    const { promise: ready, resolve } = Promise.withResolvers<void>();
    const hostKey = module.host?.key;
    const restored = recovery(
      "Allocator recovery",
      async () => {
        const repairs = hostKey
          ? await recoverIfLost(db, module.read, hostKey, () =>
              deletedKeys(module),
            )
          : null;
        resolve();
        if (repairs) await service.dispatchRepairs(repairs);
      },
      active,
    );
    restored.run().catch(() => undefined);
    return { db, service, ready };
  })();
  opened.catch(() => undefined);

  let pass: ReturnType<typeof recovery> | undefined;
  const first = new FirstOnly();
  return async (driveHeader: PHDocumentHeader) => {
    const { db, service, ready } = await opened!;
    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      documentType: ["issueyard/project", "issueyard/issue", "issueyard/plan"],
      scope: ["global", "document"],
    };
    const processor = new Allocator(NAMESPACE, filter, db, driveHeader.id);
    processor.first = first;
    processor.service = service;
    // One timer per process, started after the tables exist (02 "Processor
    // instances": routes and timers once per process).
    sweepTimer ??= setInterval(() => {
      void service.sweep();
    }, REDISPATCH_AFTER_MS);
    // A browser's timers have no unref.
    sweepTimer.unref?.();
    processor.ready = ready;
    processor.read = read;
    // Once, and here rather than in the outer function: the host has fixed by
    // now where a new version's deliveries begin, so no operation falls
    // between the two (02 "Recovery").
    if (!pass) {
      pass = recovery(
        "Allocator catch-up",
        async () => {
          await ready;
          await runRecovery(() => catchUp(db, module.read, read, service));
        },
        active,
      );
      pass.run().catch(() => undefined);
    }
    processor.refill = pass.run;
    processor.retry = pass.retry;
    return [
      {
        processor,
        filter,
        // From the beginning, a new version of the package would wait for the
        // whole log, once for each drive, before it gave a number.
        startFrom: "current",
        // The host lets these go before the replays of other packages, which
        // can take an hour. The allocator reads the states itself.
        replayState: "operations",
        id: "allocator",
      },
    ];
  };
};
