import { useEffect, type RefObject } from "react";
import { dispatchAsync } from "../../lib/dispatch.js";
import { t } from "../../strings/index.js";
import { attachFiles, useAttachmentService } from "../issue/attach.js";
import type { IssueScope } from "../issue/scope.js";
import { moveToBox, useTray } from "../issue/uploads.js";
import { useWaitForUploads } from "../issue/wait-for-uploads.js";
import type { PlanEditorHandle } from "./editor.js";

/**
 * The files of a plan. They are attached to its issue (07 "Attachments"),
 * and their Markdown goes into the plan once they are up, so editing ends
 * only then.
 */
export function usePlanFiles(options: {
  scope: IssueScope;
  planId: string;
  isEditing: boolean;
  editor: RefObject<PlanEditorHandle | null>;
  /** Ends editing: someone pressed Done, and every file is up. */
  onDone: () => void;
}) {
  const { scope, planId, isEditing, editor } = options;
  const service = useAttachmentService();
  const issueId = scope.issue.header.id;
  const place = `plan:${planId}`;
  const { uploads } = useTray(issueId, place);
  const wait = useWaitForUploads({
    uploads,
    waiting: t("uploads.wait.plan"),
    // The last file's Markdown goes into the text first.
    onReady: () => setTimeout(options.onDone),
  });
  // Away from the plan, its files go on in the issue's box.
  useEffect(
    () => (isEditing ? () => moveToBox(issueId, place) : undefined),
    [isEditing, issueId, place],
  );
  const attach = service.available
    ? (files: File[]) =>
        attachFiles(files, {
          documentId: issueId,
          place,
          held: scope.issue.state.global.attachments.length,
          service,
          dispatch: (action) => dispatchAsync(scope.dispatch, action),
        })
    : undefined;
  return {
    place,
    wait,
    /** Attaches files, and resolves with their Markdown. */
    attach,
    /** Attaches files, and adds each at the end of the text. */
    add:
      attach &&
      ((files: File[]) => {
        for (const file of files)
          void attach([file]).then(([markdown]) => {
            if (markdown) editor.current?.append(markdown, file.name);
          });
      }),
  };
}
