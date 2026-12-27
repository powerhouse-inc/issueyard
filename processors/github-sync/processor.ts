import { RelationalDbProcessor } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { up } from "./migrations.js";
import type { GithubSyncDB } from "./schema.js";
import type { GithubSyncService } from "./service.js";
import { FirstOnly, inTurn } from "../shared/index.js";

/**
 * One instance per drive on one namespace and one service, so the schedule
 * and the routes exist once per process (02 "Processor instances"). Every
 * drive's instance receives every operation, and the first one handles it;
 * the service's reactions are safe to repeat.
 */
export class GithubSync extends RelationalDbProcessor<GithubSyncDB> {
  service: GithubSyncService | undefined;
  /** The factory gives the instances of all drives the same one. */
  first = new FirstOnly();
  /** Called once when the host disconnects this instance. */
  disconnected: (() => void) | undefined;

  override onOperations(operations: OperationWithContext[]): Promise<void> {
    const { service } = this;
    if (!service) return Promise.resolve();
    // One that throws leaves the whole batch to the next instance.
    return this.first.run(operations, async (fresh) => {
      await service.onOperations(fresh);
      return [];
    });
  }

  override async clear(): Promise<void> {
    this.first.forget();
    await super.clear();
  }

  override onDisconnect(): Promise<void> {
    this.disconnected?.();
    this.disconnected = undefined;
    return Promise.resolve();
  }

  static override getNamespace(_driveId: string): string {
    return "GithubSync";
  }

  override async initAndUpgrade(): Promise<void> {
    await inTurn(GithubSync.getNamespace(""), () => up(this.relationalDb));
  }
}
