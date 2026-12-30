import {
  markLocalDriveWrite,
  type WriteHandle,
} from "@powerhousedao/reactor-browser";
import type { Action, PHDocument } from "document-model";
import type { DriveClient } from "./open-client.js";
import type { getFullReactorClient } from "./reactor.js";
import { notifyDriveChanged } from "./workspace.js";

type Client = NonNullable<ReturnType<typeof getFullReactorClient>>;

/** Puts a new document into a drive with its first change, and answers how that change went. */
export async function makeDocument(
  client: Client,
  driveId: string,
  document: PHDocument,
  first: Action[],
  folderId?: string,
): Promise<Awaited<WriteHandle["readable"]>> {
  markLocalDriveWrite(driveId);
  const { makeIn } = client as Partial<DriveClient>;
  let receipt;
  if (makeIn) receipt = await makeIn(driveId, document, first, folderId);
  else {
    const added = await client.write.drives.addFile(
      driveId,
      document,
      folderId,
    );
    await added.readable;
    const handle = await client.write.execute(added.documentId, "main", first);
    receipt = await handle.readable;
  }
  notifyDriveChanged(driveId);
  return receipt;
}
