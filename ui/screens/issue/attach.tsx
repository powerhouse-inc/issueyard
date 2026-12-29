import {
  getAttachmentClient,
  useAttachments,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { Issue } from "document-models/issue";
import {
  createContext,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { useAccount } from "../../lib/account.js";
import { at, newId } from "../../lib/dispatch.js";
import { localSwitchboardOrigin } from "../../lib/first-run.js";
import {
  replicaOwnerUrl,
  useOwnerReachable,
} from "../../lib/owner-reachable.js";
import { assertWritable } from "../../lib/reactor.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import type { IssueAction } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { isHtml } from "./html-preview.js";

export const IMAGE_MAX = 10 * 1024 * 1024;
export const FILE_MAX = 50 * 1024 * 1024;

type Ref = `attachment://v${number}:${string}`;
export type Prepared = {
  ref: Ref;
  sizeBytes: number;
  mimeType: string;
  name: string;
  upload: (onProgress: (percent: number) => void) => Promise<void>;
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
    const client = getAttachmentClient();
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
      upload: async (onProgress) => {
        assertWritable();
        await client.upload(
          { preprocessed: prepared },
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

type Pending = {
  stage: "uploading" | "failed";
  percent: number;
  retry: () => void;
};
let pending = new Map<string, Pending>();
const listeners = new Set<() => void>();
const setPending = (id: string, value: Pending | undefined) => {
  pending = new Map(pending);
  if (value) pending.set(id, value);
  else pending.delete(id);
  for (const l of listeners) l();
};
/** The uploads under way, by attachment id. */
export const usePending = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => pending,
  );

/**
 * Markdown for an attachment (05 "Attachments"): the embed form for an image
 * or an HTML page, a link for anything else.
 */
export const attachmentMarkdown = (
  name: string,
  ref: string,
  mimeType: string,
) =>
  mimeType.startsWith("image/") || isHtml({ name, mimeType })
    ? `![${name}](${ref})`
    : `[${name}](${ref})`;

/** The file's size check before any operation (05: limits are enforced twice). */
export function sizeProblem(sizeBytes: number, mimeType: string) {
  if (sizeBytes === 0) return "ATTACHMENT_EMPTY";
  if (sizeBytes > (mimeType.startsWith("image/") ? IMAGE_MAX : FILE_MAX))
    return "ATTACHMENT_TOO_LARGE";
  return null;
}

/**
 * Attaches files in the documented order: hash, then ADD_ATTACHMENT, then
 * the upload, because bytes no operation references are served to no one.
 * Returns the Markdown of each attached file.
 */
export async function attachFiles(
  files: File[],
  options: {
    documentId: string;
    service: AttachmentService;
    dispatch: (action: IssueAction) => Promise<void>;
  },
): Promise<string[]> {
  const snippets: string[] = [];
  for (const file of files) {
    const prepared = await options.service.prepare(file, options.documentId);
    const problem = sizeProblem(prepared.sizeBytes, prepared.mimeType);
    if (problem) {
      toast.error(
        t(
          problem === "ATTACHMENT_EMPTY"
            ? "issue.attachment.empty"
            : "issue.attachment.tooLarge",
          { name: file.name },
        ),
      );
      continue;
    }
    const id = newId();
    await options.dispatch(
      Issue.actions.addAttachment({
        id,
        ref: prepared.ref,
        name: prepared.name,
        mimeType: prepared.mimeType,
        sizeBytes: prepared.sizeBytes,
        at: at(),
      }),
    );
    snippets.push(
      attachmentMarkdown(prepared.name, prepared.ref, prepared.mimeType),
    );
    const run = () => {
      setPending(id, { stage: "uploading", percent: 0, retry: run });
      prepared
        .upload((percent) =>
          setPending(id, { stage: "uploading", percent, retry: run }),
        )
        .then(
          () => setPending(id, undefined),
          () => setPending(id, { stage: "failed", percent: 0, retry: run }),
        );
    };
    run();
  }
  return snippets;
}
