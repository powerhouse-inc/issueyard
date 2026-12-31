import {
  getAttachmentClient,
  useAttachments,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { Issue } from "document-models/issue";
import { createContext, useContext, type ReactNode } from "react";
import { useAccount } from "../../lib/account.js";
import { at, newId } from "../../lib/dispatch.js";
import { localSwitchboardOrigin } from "../../lib/first-run.js";
import { embeddedServer } from "../../lib/mount.js";
import {
  replicaOwnerUrl,
  useOwnerReachable,
} from "../../lib/owner-reachable.js";
import { assertWritable } from "../../lib/reactor.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import type { IssueAction } from "../../lib/workspace.js";
import { ownClient } from "../../files/own-client.js";
import { isMedia, kindOfAttachment } from "../../files/view/attachment.js";
import { isHtml } from "./html-preview.js";
import { addUploads } from "./uploads.js";

type Ref = `attachment://v${number}:${string}`;
export type Prepared = {
  ref: Ref;
  sizeBytes: number;
  mimeType: string;
  name: string;
  upload: (
    onProgress: (percent: number) => void,
    signal?: AbortSignal,
  ) => Promise<void>;
};

/** Hashing and uploading (docs, "Upload and show attachments"); tests use a fake. */
export interface AttachmentService {
  available: boolean;
  /** Hashes the file; no bytes leave the device. */
  prepare(file: File, documentId: string): Promise<Prepared>;
}

const reactorService = (available: boolean): AttachmentService => ({
  available,
  async prepare(file, documentId) {
    const server = embeddedServer();
    const client = server ? await ownClient(server) : getAttachmentClient();
    if (!client) throw new Error("AttachmentClient not available");
    const typed = file.type
      ? file
      : new File([file], file.name, { type: "application/octet-stream" });
    const prepared = await client.preprocess(typed, { documentId });
    return {
      ref: prepared.ref,
      sizeBytes: prepared.sizeBytes,
      mimeType: prepared.options.mimeType,
      name: file.name,
      upload: async (onProgress, signal) => {
        assertWritable();
        await client.upload(
          { preprocessed: prepared, signal },
          {
            onProgress: (p) =>
              onProgress(
                p.total
                  ? (100 * p.loaded) / p.total
                  : p.stage === "done"
                    ? 100
                    : 0,
              ),
          },
        );
      },
    };
  },
});

const ServiceContext = createContext<AttachmentService | null>(null);
export function AttachmentServiceProvider(props: {
  service: AttachmentService;
  children: ReactNode;
}) {
  return (
    <ServiceContext.Provider value={props.service}>
      {props.children}
    </ServiceContext.Provider>
  );
}
/**
 * Attaching needs the attachment client, and on a replicated workspace the
 * owner, which stores the bytes.
 */
export function useAttachmentService(): AttachmentService {
  const provided = useContext(ServiceContext);
  const account = useAccount();
  const driveId = useOptionalWorkspace()?.driveId;
  const local = localSwitchboardOrigin(useDefaultDrivesUrl());
  const owner =
    account.status === "ready" && driveId
      ? replicaOwnerUrl(account.memberships, driveId, local)
      : undefined;
  const ownerReachable = useOwnerReachable(owner);
  const available = useAttachments() !== undefined && ownerReachable;
  return provided ?? reactorService(available);
}

/**
 * Markdown for an attachment (05 "Attachments"): the embed form for what a
 * text shows in place (pictures, videos, sounds, HTML pages), else a link.
 */
export const attachmentMarkdown = (
  name: string,
  ref: string,
  mimeType: string,
) =>
  isMedia(kindOfAttachment({ ref, name, mimeType })) ||
  isHtml({ name, mimeType })
    ? `![${name}](${ref})`
    : `[${name}](${ref})`;

/**
 * Attaches files to a document (uploads.ts): made smaller, uploaded, and
 * only then ADD_ATTACHMENT, so an attachment always has its bytes. Resolves
 * with the Markdown of what was attached once that is done, which takes
 * minutes for a video; a file that was removed has none.
 */
export async function attachFiles(
  files: File[],
  options: {
    documentId: string;
    service: AttachmentService;
    dispatch: (action: IssueAction) => Promise<void>;
    /** The field that shows them on their way, instead of the issue's box. */
    place?: string;
    /** How many the issue holds already. */
    held?: number;
  },
): Promise<string[]> {
  const { dispatch, ...rest } = options;
  const attached = await Promise.all(
    addUploads(files, {
      ...rest,
      attach: (file) =>
        dispatch(
          Issue.actions.addAttachment({ id: newId(), ...file, at: at() }),
        ),
    }),
  );
  return attached.flatMap((file) =>
    file ? [attachmentMarkdown(file.name, file.ref, file.mimeType)] : [],
  );
}
