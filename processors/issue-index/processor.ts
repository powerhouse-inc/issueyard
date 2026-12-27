import {
  deletedDocumentId,
  RelationalDbProcessor,
  type IRelationalDb,
  type ProcessorFilter,
} from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { messageOf, inTurn } from "../shared/index.js";
import { up } from "./migrations.js";
import { NO_RESOLVER, Projection, type IndexResolver } from "./projection.js";
import type { History } from "./history.js";
import type { DB } from "./schema.js";
import { analyzeAfter } from "./statistics.js";

export type { DB } from "./schema.js";

const listeners = new Set<() => void>();

/**
 * Calls `listener` after each batch the index applies, in this process: the
 * index subgraph's `indexChanges` subscription wakes on it instead of
 * polling. Returns the function that removes the listener.
 */
export function onIndexChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** `index_changes` keeps a day of changes (03 "Index tables"). */
export const CHANGE_RETENTION_MS = 24 * 60 * 60 * 1000;

const chains = new Map<string, Promise<void>>();

/**
 * Every drive's instance receives the same operations at once, and the
 * projection reads a row's head before it rewrites the row's children, so two
 * instances on one document would both pass the head check and both insert.
 * One document's operations run one at a time across the instances.
 */
async function serially(documentId: string, run: () => Promise<void>) {
  const turn = (chains.get(documentId) ?? Promise.resolve()).then(run, run);
  chains.set(documentId, turn);
  try {
    await turn;
  } finally {
    if (chains.get(documentId) === turn) chains.delete(documentId);
  }
}

/**
 * The `issue-index` processor of 02 "Read path". Every drive's instance
 * writes the one namespace; `head_operation_index` makes the second write
 * of an operation a no-op. It never throws out of `onOperations`: an
 * operation it can't index goes to `index_errors`.
 */
export class IssueIndex extends RelationalDbProcessor<DB> {
  private readonly projection: Projection;
  private readonly instanceDrive: string;
  /** What the index missed while it didn't run; the instances share one. */
  private readonly history: History | undefined;
  /** Fills the tables from the documents; the factory sets it. */
  refill: (() => Promise<void>) | undefined;

  constructor(
    namespace: string,
    filter: ProcessorFilter,
    relationalDb: IRelationalDb<DB>,
    driveId: string,
    resolver: IndexResolver = NO_RESOLVER,
    history?: History,
  ) {
    super(namespace, filter, relationalDb, driveId);
    this.instanceDrive = driveId;
    this.projection = new Projection(relationalDb, resolver);
    this.history = history;
  }

  override async onOperations(
    operations: OperationWithContext[],
  ): Promise<void> {
    const read = new Set<string>();
    for (const entry of operations) {
      const { documentId, documentType, scope } = entry.context;
      // A replay brings operations without their state (the factory says why).
      // What the document has says it all, once for each delivery.
      if (this.history && scope === "global" && !entry.context.resultingState) {
        if (read.has(documentId)) continue;
        read.add(documentId);
        await this.bringUpToDate(documentId, documentType);
        continue;
      }
      await serially(documentId, async () => {
        // The first operation of a document may come before the pass over all
        // documents reached it (02 "Recovery").
        await this.catchUp(documentId, () => this.history?.before(entry));
        await this.index(entry);
      });
    }
    await this.indexed(operations.length);
  }

  /** Indexes what a document has and its row doesn't show (02 "Recovery"). */
  async bringUpToDate(
    documentId: string,
    documentType: string,
  ): Promise<number> {
    let count = 0;
    await serially(documentId, async () => {
      count = await this.catchUp(documentId, () =>
        this.history?.missing(documentId, documentType),
      );
    });
    if (count > 0) await this.indexed(count);
    return count;
  }

  /** Drops the rows of a document that was deleted while the index didn't run. */
  async forget(documentId: string, documentType: string): Promise<void> {
    await serially(documentId, async () => {
      try {
        await this.projection.deleteDocument(documentId, documentType);
      } catch (error) {
        await this.recordError(documentId, "", error);
      }
    });
    await this.indexed(1);
  }

  private async catchUp(
    documentId: string,
    read: () => Promise<OperationWithContext[]> | undefined,
  ): Promise<number> {
    try {
      const missed = (await read()) ?? [];
      for (const entry of missed) await this.index(entry);
      return missed.length;
    } catch (error) {
      await this.recordError(documentId, "", error);
      return 0;
    }
  }

  private async index(entry: OperationWithContext): Promise<void> {
    try {
      const deleted = deletedDocumentId(entry);
      if (deleted !== undefined)
        await this.projection.deleteDocument(
          deleted,
          entry.context.documentType,
        );
      else await this.projection.apply(entry);
    } catch (error) {
      await this.recordError(
        entry.context.documentId,
        entry.operation.id,
        error,
      );
    }
  }

  private async indexed(operations: number): Promise<void> {
    for (const listener of listeners) listener();
    try {
      await this.relationalDb
        .deleteFrom("index_changes")
        .where("at", "<", new Date(Date.now() - CHANGE_RETENTION_MS))
        .execute();
    } catch {
      // Pruning is retried with the next batch.
    }
    await analyzeAfter(this.relationalDb, operations);
  }

  private async recordError(
    documentId: string,
    operationId: string,
    error: unknown,
  ): Promise<void> {
    try {
      await this.relationalDb
        .insertInto("index_errors")
        .values({
          document_id: documentId,
          drive_id: this.instanceDrive,
          operation_id: operationId,
          error: messageOf(error),
          at: new Date(),
        })
        .execute();
    } catch {
      // Nothing else holds the error when its table can't be written.
    }
  }

  onDisconnect(): Promise<void> {
    return Promise.resolve();
  }

  /** An admin's rerun: the host would replay only what came since the install. */
  override async clear(): Promise<void> {
    await super.clear();
    this.history?.restart();
    await this.refill?.();
  }

  /** One namespace for every drive (02 "Processor instances"). */
  static override getNamespace(_driveId: string): string {
    return "IssueIndex";
  }

  override async initAndUpgrade(): Promise<void> {
    await inTurn(IssueIndex.getNamespace(""), () => up(this.relationalDb));
  }
}
