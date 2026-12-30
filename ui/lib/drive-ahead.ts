// Connect shows a drive's app once it lists the drive, and it lists a drive
// once the sync has brought it. On a first visit to a Connect with many drives
// they come one after another, and Issueyard's can be the last. So the drive
// this page was opened with is read on its Switchboard, and stands in Connect's
// list until Connect has it itself. The app reads the rest there anyway
// (`drive-client.tsx`).
import {
  DriveCollectionId,
  extractDriveSlugFromPath,
  fetchDriveInfo,
  findDriveBySlug,
  getCurrentPathname,
  getPHStore,
  GraphQLReactorClient,
  ambientRenownTokenProvider,
  refreshDrive,
  setDrives,
  type PHGlobal,
} from "@powerhousedao/reactor-browser";
import { onPerson, signedIn } from "./person.js";

type Drive = NonNullable<PHGlobal["drives"]>[number];

const served = new Map<string, string>();

/** The Switchboard that a drive of `listDriveAhead` was read on. */
export const servedFrom = (driveId: string) => served.get(driveId);

/** The drive with this slug, if its Switchboard has it and it asks for `app`. */
async function readDrive(
  server: string,
  slug: string,
  app: string,
): Promise<Drive | undefined> {
  const { id, meta } = await fetchDriveInfo(`${server}/d/${slug}`);
  if (meta?.preferredEditor !== app) return undefined;
  const client = new GraphQLReactorClient({
    url: `${server}/graphql`,
    realtime: false,
    tokenProvider: ambientRenownTokenProvider,
  });
  return client.get<Drive>(id);
}

/** Whether Connect syncs the drive: at first not yet, and not when it was removed. */
function isSynced(driveId: string): boolean {
  const collection = DriveCollectionId.forDrive(driveId);
  const { syncManager } =
    getPHStore()?.reactorClientModule?.reactorModule?.syncModule ?? {};
  return !!syncManager
    ?.list()
    .some(({ meta }) => meta.collectionId.equals(collection));
}

/**
 * Lists the drive this page was opened with before Connect's sync has brought
 * it, when `app` is the one that shows it. Returns how to stop.
 */
export function listDriveAhead(app: string): () => void {
  /** For whom the drive was asked. */
  let asked: string | undefined;
  let ahead: Drive | undefined;
  let wasSynced = false;

  const ask = async (person: string) => {
    const { drives, defaultDrivesUrl } = getPHStore() ?? {};
    const slug = extractDriveSlugFromPath(getCurrentPathname());
    const isListed = !slug || !!findDriveBySlug(drives, slug);
    if (isListed || !defaultDrivesUrl) return stop();
    const server = new URL(defaultDrivesUrl).origin;
    const drive = await readDrive(server, slug, app);
    if (asked !== person || signedIn() !== person) return;
    if (!drive) return stop();
    served.set(drive.header.id, server);
    ahead = drive;
    look(person);
  };

  const look = (person: string | undefined) => {
    const { drives, reactorClientModule } = getPHStore() ?? {};
    // Connect without copies has its drives from the Switchboard already.
    if (!drives || !reactorClientModule) return;
    if (person && person !== asked) {
      // What the one before could read isn't for this person.
      const { id } = ahead?.header ?? {};
      ahead = undefined;
      asked = person;
      const cleared = id
        ? refreshDrive(reactorClientModule.client, id)
        : Promise.resolve();
      // Without an answer the drive comes with the sync.
      cleared.then(() => ask(person)).catch(stop);
      return;
    }
    if (!ahead) return;
    const { id } = ahead.header;
    const synced = isSynced(id);
    const wasRemoved = wasSynced && !synced;
    wasSynced ||= synced;
    const listed = drives.find(({ header }) => header.id === id);
    if (listed === ahead) return;
    // Connect lists its own copy now, or the person removed the drive.
    if (listed || wasRemoved) return stop();
    // Connect lists what its copies hold whenever another drive arrives.
    setDrives([...drives, ahead]);
  };

  const stopListening = onPerson(look);
  const stop = () => {
    asked = ahead = undefined;
    stopListening();
  };
  look(signedIn());
  return stop;
}
