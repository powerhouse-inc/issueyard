import { RelationalDbProcessor } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { up } from "./migrations.js";
import type { AllocatorDB } from "./schema.js";
import type { AllocatorService } from "./service.js";
import { type DocumentReader, FirstOnly, inTurn } from "../shared/index.js";

/**
 * One instance per drive, all on one namespace and one service: the claim
 * by operation id decides which instance answers a trigger (02 "Processor
 * instances").
 */
export class Allocator extends RelationalDbProcessor<AllocatorDB> {
  service: AllocatorService | undefined;
  /** The factory gives the instances of all drives the same one. */
  first = new FirstOnly();
  /** Compares the tables with the documents; the factory sets it. */
  refill: (() => Promise<void>) | undefined;
  /** Asks for the same later, after a failed delivery; the factory sets it. */
  retry: (() => void) | undefined;
  /** Until the counters are there, no number is given; the factory sets it. */
  ready: Promise<void> = Promise.resolve();

  /**
   * An admin's rerun. The tables stay: the counters in them know numbers no
   * document shows yet, and the other drives' instances go on numbering from
   * them meanwhile. What differs from the documents is put right.
   */
  override async clear(): Promise<void> {
    this.first.forget();
    await this.refill?.();
  }

  /** Reads a document as it is now; the factory sets it. */
  read: DocumentReader | undefined;

  override async onOperations(
    operations: OperationWithContext[],
  ): Promise<void> {
    await this.ready;
    await this.first.run(operations, (fresh) => this.take(fresh));
  }

  /** The host stops a processor that throws, and with it all numbering. */
  private async take(
    operations: OperationWithContext[],
  ): Promise<OperationWithContext[]> {
    const failed = await this.withStates(operations)
      .then((entries) => this.service?.onOperations(entries))
      .catch(() => operations);
    if (!failed || failed.length === 0) return [];
    this.retry?.();
    // The ones that got a state are not the ones that came.
    const ids = new Set(failed.map(({ operation }) => operation.id));
    return operations.filter(({ operation }) => ids.has(operation.id));
  }

  /** A replay brings operations without a state: they get the present one. */
  private async withStates(
    operations: OperationWithContext[],
  ): Promise<OperationWithContext[]> {
    const { read } = this;
    if (!read) return operations;
    const states = new Map<string, string | undefined>();
    const filled: OperationWithContext[] = [];
    for (const entry of operations) {
      const { documentId, resultingState, scope } = entry.context;
      if (resultingState || scope !== "global") {
        filled.push(entry);
        continue;
      }
      if (!states.has(documentId)) {
        const document = await read(documentId);
        states.set(documentId, document && JSON.stringify(document.state));
      }
      const state = states.get(documentId);
      filled.push(
        state === undefined
          ? entry
          : { ...entry, context: { ...entry.context, resultingState: state } },
      );
    }
    return filled;
  }

  override onDisconnect(): Promise<void> {
    return Promise.resolve();
  }

  static override getNamespace(_driveId: string): string {
    return "Allocator";
  }

  override async initAndUpgrade(): Promise<void> {
    await inTurn(Allocator.getNamespace(""), () => up(this.relationalDb));
  }
}
