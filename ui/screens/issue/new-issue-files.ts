/**
 * The files of a new issue. They go up while someone writes; the issue is
 * created once all of them are up, together with their attachments.
 */
import { useEffect, useState } from "react";
import { newId } from "../../lib/dispatch.js";
import { t } from "../../strings/index.js";
import type { AttachmentService } from "./attach.js";
import { addUploads, clearUploads, useTray, type Attached } from "./uploads.js";
import { useWaitForUploads } from "./wait-for-uploads.js";

export function useNewIssueFiles(options: {
  workspaceId: string;
  /** A draft from a link is its own, and ends with its window. */
  isFromLink: boolean;
  service: AttachmentService;
  /** Creates the issue: someone asked for it, and every file is up. */
  onReady: () => void;
}) {
  const { workspaceId, isFromLink, service } = options;
  const [draftId] = useState(
    () => `new-issue:${isFromLink ? newId() : workspaceId}`,
  );
  const { uploads } = useTray(draftId);
  const wait = useWaitForUploads({
    uploads,
    waiting: t("uploads.wait.create"),
    onReady: options.onReady,
  });
  useEffect(
    () => () => {
      if (isFromLink) clearUploads(draftId);
    },
    [isFromLink, draftId],
  );

  return {
    draftId,
    names: uploads.map((upload) => upload.name),
    attached: uploads.flatMap(({ attached }): Attached[] =>
      attached ? [attached] : [],
    ),
    add: service.available
      ? (files: File[]) =>
          void addUploads(files, {
            documentId: draftId,
            storeWith: workspaceId,
            service,
          })
      : undefined,
    clear: () => {
      wait.forget();
      clearUploads(draftId);
    },
    wait,
  };
}
