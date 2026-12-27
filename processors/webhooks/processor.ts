import {
  RelationalDbProcessor,
  type IRelationalDb,
  type ProcessorFilter,
} from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import type { WebhookEngine } from "./engine.js";
import { up } from "./migrations.js";
import type { DB } from "./schema.js";
import { FirstOnly, inTurn } from "../shared/index.js";

/**
 * The webhooks of 11 "Webhooks". One instance per drive, all sharing one
 * engine and one courier (02 "Processor instances").
 */
export class Webhooks extends RelationalDbProcessor<DB> {
  engine: WebhookEngine | undefined;
  /** The factory gives the instances of all drives the same one. */
  first = new FirstOnly();

  constructor(
    namespace: string,
    filter: ProcessorFilter,
    relationalDb: IRelationalDb<DB>,
    driveId: string,
  ) {
    super(namespace, filter, relationalDb, driveId);
  }

  override onOperations(operations: OperationWithContext[]): Promise<void> {
    const { engine } = this;
    if (!engine) return Promise.resolve();
    return this.first.run(operations, (fresh) => engine.onOperations(fresh));
  }

  override async clear(): Promise<void> {
    this.first.forget();
    await super.clear();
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
