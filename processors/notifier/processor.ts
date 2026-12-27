import {
  RelationalDbProcessor,
  type IRelationalDb,
  type ProcessorFilter,
} from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { up } from "./migrations.js";
import type { NotifierEngine } from "./engine.js";
import type { DB } from "./schema.js";
import { FirstOnly, inTurn } from "../shared/index.js";

/**
 * The notifier of 11 "How the notifier works": one namespace holds the
 * `notifications` table and the notifier's private tables. One instance per
 * drive, all sharing one engine (02 "Processor instances").
 */
export class Notifier extends RelationalDbProcessor<DB> {
  engine: NotifierEngine | undefined;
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
    return "Notifier";
  }

  override async initAndUpgrade(): Promise<void> {
    await inTurn(Notifier.getNamespace(""), () => up(this.relationalDb));
  }
}
