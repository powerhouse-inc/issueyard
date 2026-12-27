import { RelationalDbProcessor } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { up } from "./migrations.js";
import type { AllocatorDB } from "./schema.js";
import type { AllocatorService } from "./service.js";
import { type DocumentReader, inTurn } from "../shared/index.js";

/**
 * One instance per drive, all on one namespace and one service: the claim
 * by operation id decides which instance answers a trigger (02 "Processor
 * instances").
 */
export class Allocator extends RelationalDbProcessor<AllocatorDB> {
  service: AllocatorService | undefined;
  /** Fills the tables from the documents; the factory sets it. */
  refill: (() => Promise<void>) | undefined;

  /** An admin's rerun: the host would replay only what came since the install. */
  override async clear(): Promise<void> {
    await super.clear();
    await this.refill?.();
  }

  /** Reads a document as it is now; the factory sets it. */
  read: DocumentReader | undefined;

  override async onOperations(
    operations: OperationWithContext[],
  ): Promise<void> {
    await this.service?.onOperations(await this.withStates(operations));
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
