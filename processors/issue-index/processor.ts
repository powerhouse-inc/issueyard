import {
  deletedDocumentId,
  RelationalDbProcessor,
  type IRelationalDb,
  type ProcessorFilter,
} from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { FirstOnly, messageOf, inTurn } from "../shared/index.js";
import { up } from "./migrations.js";
import {
  Missing,
  NO_RESOLVER,
  Projection,
  type IndexResolver,
} from "./projection.js";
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
  private readonly resolver: IndexResolver;
  private readonly instanceDrive: string;
  /** What the index missed while it didn't run; the instances share one. */
  private readonly history: History | undefined;
  /** The factory gives the instances of all drives the same one. */
  first = new FirstOnly();
  /** Fills the tables from the documents; the factory sets it. */
  refill: (() => Promise<void>) | undefined;
  /** Asks for the same later, after a failed delivery; the factory sets it. */
  retry: (() => void) | undefined;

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
    this.resolver = resolver;
    this.history = history;
  }

  override onOperations(operations: OperationWithContext[]): Promise<void> {
    return this.first.run(operations, (fresh) => this.take(fresh));
  }

  /** Indexes each, and returns those that failed. */
  private async take(
    operations: OperationWithContext[],
  ): Promise<OperationWithContext[]> {
    const failed: OperationWithContext[] = [];
    const read = new Set<string>();
    for (const entry of operations) {
      const { documentId, documentType, scope } = entry.context;
      // A replay brings operations without their state (the factory says why).
      // What the document has says it all, once for each delivery.
      try {
        if (
          this.history &&
          scope === "global" &&
          !entry.context.resultingState
        ) {
          if (read.has(documentId)) continue;
          read.add(documentId);
          await this.bringUpToDate(documentId, documentType);
          continue;
        }
        // The first operation of a document may come before the pass over all
        // documents reached it (02 "Recovery").
        await this.write(documentId, entry.operation.id, async () => [
          ...((await this.history?.before(entry)) ?? []),
          entry,
        ]);
      } catch {
        failed.push(entry);
        this.retry?.();
      }
    }
    await this.indexed(operations.length);
    return failed;
  }

  /** Indexes what a document has and its row doesn't show (02 "Recovery"). */
  async bringUpToDate(
    documentId: string,
    documentType: string,
  ): Promise<number> {
    let count = 0;
    try {
      count = await this.write(
        documentId,
        "",
        async () =>
          (await this.history?.missing(documentId, documentType)) ?? [],
      );
    } catch (error) {
      // An issue whose project is gone can't be listed, and no retry helps.
      if (!(error instanceof Missing)) throw error;
    }
    if (count > 0) await this.indexed(count);
    return count;
  }

  /** Drops the rows of a document that was deleted while the index didn't run. */
  async forget(documentId: string, documentType: string): Promise<void> {
    await serially(documentId, () =>
      this.recorded(documentId, "", () =>
        this.together((projection) =>
          projection.deleteDocument(documentId, documentType),
        ),
      ),
    );
    await this.indexed(1);
  }

  /**
   * Writes operations of one document, the head with everything derived from
   * it, or nothing. Returns how many there were.
   */
  private async write(
    documentId: string,
    operationId: string,
    read: () => Promise<OperationWithContext[]>,
  ): Promise<number> {
    let count = 0;
    await serially(documentId, () =>
      this.recorded(documentId, operationId, async () => {
        const entries = await read();
        count = entries.length;
        if (count === 0) return;
        await this.together(async (projection) => {
          for (const [i, entry] of entries.entries()) {
            const deleted = deletedDocumentId(entry);
            try {
              if (deleted === undefined) await projection.apply(entry);
              else
                await projection.deleteDocument(
                  deleted,
                  entry.context.documentType,
                );
            } catch (error) {
              // A project the issue has left may be gone for good; the
              // operations after it still make its rows right.
              if (!(error instanceof Missing) || i === count - 1) throw error;
            }
          }
        });
      }),
    );
    return count;
  }

  private together(
    work: (projection: Projection) => Promise<void>,
  ): Promise<void> {
    return this.relationalDb
      .transaction()
      .execute((trx) => work(new Projection(trx, this.resolver)));
  }

  /** Notes a failure in `index_errors` and passes it on. */
  private async recorded(
    documentId: string,
    operationId: string,
    work: () => Promise<void>,
  ): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.history?.retry(documentId);
      await this.recordError(documentId, operationId, error);
      throw error;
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
    this.first.forget();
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
