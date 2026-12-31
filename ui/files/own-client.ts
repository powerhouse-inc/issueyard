/**
 * A client for files that signs in as the rest of the app does. Connect's own
 * gives each request a pass of ten seconds: on a device whose clock is slow it
 * is over before it arrives, and the Switchboard refuses to take the file.
 */
import type { IAttachmentClient } from "@powerhousedao/reactor-attachments/client";
import { ambientRenownTokenProvider } from "@powerhousedao/reactor-browser";

const clients = new Map<string, Promise<IAttachmentClient>>();

async function make(origin: string): Promise<IAttachmentClient> {
  const {
    createAttachmentClient,
    createRemoteAttachmentService,
    createXhrUploadTransport,
  } = await import("@powerhousedao/reactor-attachments/client");
  return createAttachmentClient(
    createRemoteAttachmentService({
      remoteUrl: origin,
      jwtHandler: ambientRenownTokenProvider,
      uploadTransport: createXhrUploadTransport(),
    }),
  );
}

export function ownClient(origin: string): Promise<IAttachmentClient> {
  const known = clients.get(origin);
  if (known) return known;
  const made = make(origin);
  clients.set(origin, made);
  // A part of the app that didn't load is asked for again.
  made.catch(() => clients.delete(origin));
  return made;
}
