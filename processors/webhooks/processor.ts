import {
  RelationalDbProcessor,
  type IRelationalDb,
  type ProcessorFilter,
} from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import type { WebhookEngine } from "./engine.js";
import { up } from "./migrations.js";
import type { DB } from "./schema.js";
import { inTurn } from "../shared/index.js";

/**
 * The webhooks of 11 "Webhooks". One instance per drive, all sharing one
 * engine and one courier (02 "Processor instances").
 */
export class Webhooks extends RelationalDbProcessor<DB> {
  engine: WebhookEngine | undefined;

  constructor(
    namespace: string,
    filter: ProcessorFilter,
    relationalDb: IRelationalDb<DB>,
    driveId: string,
  ) {
    super(namespace, filter, relationalDb, driveId);
  }

  override onOperations(operations: OperationWithContext[]): Promise<void> {
    return this.engine?.onOperations(operations) ?? Promise.resolve();
  }

  onDisconnect(): Promise<void> {
    return Promise.resolve();
  }

  static override getNamespace(_driveId: string): string {
    return "Webhooks";
  }

  override async initAndUpgrade(): Promise<void> {
    await inTurn(Webhooks.getNamespace(""), () => up(this.relationalDb));
  }
}
