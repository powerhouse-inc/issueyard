/**
 * The processors a drive needs that exists only in this browser: the index
 * the lists read and the allocator that numbers issues. They run under the
 * browser's own key, as they do under a Switchboard's. A drive that syncs
 * with a Switchboard has both there, so here it gets none.
 */
import {
  DriveCollectionId,
  getPHStore,
  type IProcessorHostModule,
  type ProcessorFactoryBuilder,
} from "@powerhousedao/reactor-browser";
import { allocatorFactoryBuilder } from "./allocator/index.js";
import { issueIndexFactoryBuilder } from "./issue-index/index.js";

/**
 * This browser's key. It has no address of its own: what it signs for its
 * user carries the user's (`madeByBot`).
 */
export function browserHost(): { key: string; address: null } {
  const renown = getPHStore()?.renown as { did?: string } | undefined;
  return { key: renown?.did ?? "", address: null };
}

type Remote = {
  meta: { collectionId: { equals(other: unknown): boolean } };
};

/** Whether the browser syncs the drive with a Switchboard. */
export function hasRemote(driveId: string): boolean {
  const reactor = getPHStore()?.reactorClientModule as
    | {
        reactorModule?: {
          syncModule?: { syncManager?: { list(): Remote[] } };
        };
      }
    | undefined;
  const collection = DriveCollectionId.forDrive(driveId);
  return !!reactor?.reactorModule?.syncModule?.syncManager
    ?.list()
    .some((remote) => remote.meta.collectionId.equals(collection));
}

const inBrowser =
  (build: ProcessorFactoryBuilder): ProcessorFactoryBuilder =>
  async (module) => {
    const host = {
      requiresPerson: false,
      get key() {
        return browserHost().key;
      },
      address: null,
    };
    const factory = await build({ ...module, host } as IProcessorHostModule);
    return async (drive, app) =>
      hasRemote(drive.id) ? [] : factory(drive, app);
  };

export const browserFactoryBuilders: ProcessorFactoryBuilder[] = [
  inBrowser(issueIndexFactoryBuilder),
  inBrowser(allocatorFactoryBuilder),
];
