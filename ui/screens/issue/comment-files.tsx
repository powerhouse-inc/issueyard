/**
 * Files in a comment, a reply or an edit of one. A file is attached to the
 * issue first, and its Markdown goes into the text once it is up, so nobody
 * sends a comment whose file isn't there.
 */
import {
  createContext,
  useContext,
  useEffect,
  useId,
  type ComponentProps,
} from "react";
import { useLateFiles } from "../../components/markdown-editor/late-text.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import { hasFiles } from "./file-drop.js";
import { MentionTextarea } from "./mention-picker.js";
import { LeftOut, UploadTray } from "./upload-tray.js";
import { dismissNotice, moveToBox, useTray } from "./uploads.js";

const COMMENT_MAX = 20_000;

type Attach = (files: File[], place?: string) => Promise<string[]>;
const AttachContext = createContext<Attach | undefined>(undefined);
/** What attaches files to the issue; undefined for someone who can't. */
export const CommentFilesProvider = AttachContext.Provider;

/** The files of one comment field; `isBusy` until all are up, or removed. */
export function useCommentFiles(options: {
  issueId: string;
  value: string;
  onText: (text: string) => void;
}) {
  const { issueId, value, onText } = options;
  const attach = useContext(AttachContext);
  const place = useId();
  const tray = useTray(issueId, place);
  const { take } = useLateFiles({
    value,
    onText,
    onFiles: attach && ((files) => attach(files, place)),
    maxLength: COMMENT_MAX,
  });
  // Without the field, its files go on in the issue's own box.
  useEffect(() => () => moveToBox(issueId, place), [issueId, place]);
  return {
    tray,
    dismiss: () => dismissNotice(issueId, place),
    isBusy: tray.uploads.some(({ status }) => status !== "done"),
    take: attach && take,
    value,
    onText,
  };
}

/** A comment's text, which takes files, with those on their way right above it. */
export function CommentField(
  props: {
    files: ReturnType<typeof useCommentFiles>;
  } & Pick<
    ComponentProps<typeof MentionTextarea>,
    "autoFocus" | "candidates" | "className" | "onKeyDown"
  >,
) {
  const { files, className, ...rest } = props;
  const { take, tray, value, onText } = files;
  return (
    <>
      {tray.uploads.length > 0 && (
        <UploadTray
          tray={tray}
          className="rounded-md border border-field-edge/50 bg-field p-3"
        />
      )}
      <LeftOut tray={tray} onDismiss={files.dismiss} />
      <MentionTextarea
        {...rest}
        aria-label={t("issue.comment.label")}
        placeholder={t("issue.comment.placeholder")}
        value={value}
        maxLength={COMMENT_MAX}
        onText={onText}
        className={cn(
          "field-sizing-content w-full resize-none rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
          className,
        )}
        onPaste={(event) => {
          const pasted = [...event.clipboardData.files];
          if (!take || pasted.length === 0) return;
          // Text that comes with a picture of itself, as from a spreadsheet.
          if (event.clipboardData.getData("text/plain")) return;
          event.preventDefault();
          take(pasted, event.currentTarget);
        }}
        onDrop={(event) => {
          if (!take || !hasFiles(event)) return;
          event.preventDefault();
          take([...event.dataTransfer.files], event.currentTarget);
        }}
      />
      {files.isBusy && (
        <p className="text-xs text-muted-foreground">
          {t("uploads.wait.comment")}
        </p>
      )}
    </>
  );
}
