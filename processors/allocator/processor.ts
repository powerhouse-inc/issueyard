import { RelationalDbProcessor } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { up } from "./migrations.js";
import type { AllocatorDB } from "./schema.js";
import type { AllocatorService } from "./service.js";
import { inTurn } from "../shared/index.js";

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

  override onOperations(operations: OperationWithContext[]): Promise<void> {
    return this.service?.onOperations(operations) ?? Promise.resolve();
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
