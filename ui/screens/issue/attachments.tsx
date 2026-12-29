import {
  useAttachmentPreview,
  useAttachments,
} from "@powerhousedao/reactor-browser";
import {
  Copy,
  Download,
  Ellipsis,
  FileCode,
  FileText,
  LoaderCircle,
  RotateCw,
  TextCursorInput,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import { ATTACHMENT_DRAG } from "../../lib/attachment-drag.js";
import type { IssueState } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { attachmentMarkdown, usePending } from "./attach.js";
import {
  AttachmentViewer,
  isImage,
  isPreviewable,
} from "./attachment-viewer.js";
import { HtmlThumbnail } from "./html-frame.js";
import { isHtml } from "./html-preview.js";
import type { MarkdownContext } from "./markdown.js";
import { TextThumbnail } from "./text-view.js";

const sizeText = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

type Attachment = IssueState["attachments"][number];

/**
 * The Attachments section: thumbnails for images, pages and text, an icon
 * for other files, and each one's name and size. A card drags into a description, comment or plan as its
 * Markdown, and its "⋯" menu names every action.
 */
export function AttachmentsSection(props: {
  context: MarkdownContext;
  attachments: Attachment[];
  editable: boolean;
  /** The plan ref that uses a file; such a file can't be removed (07 "Attachments"). */
  usedBy?: (attachment: Attachment) => string | undefined;
  onRemove: (attachment: Attachment) => void;
  /** Adds the Markdown at the end of the description; false when it doesn't fit. */
  onAddToDescription?: (markdown: string) => boolean;
}) {
  const documentId = props.context.issueId;
  const uploads = usePending();
  const [removing, setRemoving] = useState<Attachment>();
  const [viewing, setViewing] = useState<number | null>(null);
  if (props.attachments.length === 0) return null;
  const previewable = props.attachments.filter(isPreviewable);
  return (
    <section
      className="flex flex-col gap-2"
      aria-label={t("issue.section.attachments")}
    >
      <h2 className="text-sm font-medium">
        {t("issue.section.attachments")}{" "}
        <span className="text-xs text-muted-foreground">
          {props.attachments.length}
        </span>
      </h2>
      <ul className="flex flex-wrap gap-2">
        {props.attachments.map((attachment) => {
          const upload = uploads.get(attachment.id);
          const usedBy = props.usedBy?.(attachment);
          return (
            <li
              key={attachment.id}
              data-attachment={attachment.name}
              draggable
              title={t("issue.attachment.dragHint")}
              onDragStart={(event) => {
                const markdown = attachmentMarkdown(
                  attachment.name,
                  attachment.ref,
                  attachment.mimeType,
                );
                event.dataTransfer.clearData();
                event.dataTransfer.setData(ATTACHMENT_DRAG, markdown);
                event.dataTransfer.setData("text/plain", markdown);
                event.dataTransfer.effectAllowed = "copy";
              }}
              className="flex w-48 cursor-grab flex-col gap-1 rounded-md bg-muted p-2 active:cursor-grabbing"
            >
              {isPreviewable(attachment) ? (
                <button
                  type="button"
                  className="relative cursor-zoom-in rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  aria-label={t("issue.attachment.view", {
                    name: attachment.name,
                  })}
                  onClick={() => setViewing(previewable.indexOf(attachment))}
                >
                  {isImage(attachment) ? (
                    <Thumbnail
                      documentId={documentId}
                      attachment={attachment}
                    />
                  ) : isHtml(attachment) ? (
                    <>
                      <HtmlThumbnail
                        documentId={documentId}
                        attachment={attachment}
                        className="h-[110px] w-full"
                      />
                      <span className="absolute start-1.5 bottom-1.5 inline-flex h-[18px] items-center gap-1 rounded-full bg-background/90 px-1.5 text-[11px] font-medium text-foreground backdrop-blur-sm">
                        <FileCode aria-hidden className="size-3" />
                        {t("issue.attachment.html")}
                      </span>
                    </>
                  ) : (
                    <TextThumbnail
                      documentId={documentId}
                      attachment={attachment}
                      className="h-[110px] w-full"
                    />
                  )}
                </button>
              ) : (
                <FileText
                  aria-hidden
                  className="size-8 text-muted-foreground"
                />
              )}
              <div className="flex items-center gap-1">
                <span
                  className="min-w-0 flex-1 truncate text-xs"
                  title={attachment.name}
                >
                  {attachment.name}
                </span>
                <AttachmentMenu
                  documentId={documentId}
                  attachment={attachment}
                  editable={props.editable}
                  onAddToDescription={props.onAddToDescription}
                  onRemove={() =>
                    usedBy
                      ? toast.error(
                          t("plan.attachment.usedBy", { ref: usedBy }),
                        )
                      : setRemoving(attachment)
                  }
                />
              </div>
              <span className="text-[11px] text-muted-foreground">
                {upload?.stage === "uploading"
                  ? t("issue.attachment.uploading", {
                      percent: Math.round(upload.percent),
                    })
                  : upload?.stage === "failed"
                    ? t("issue.attachment.failed")
                    : sizeText(attachment.sizeBytes)}
              </span>
              {usedBy && (
                <span
                  data-used-by={usedBy}
                  className="truncate text-[11px] text-muted-foreground"
                >
                  {t("plan.attachment.usedBy", { ref: usedBy })}
                </span>
              )}
              {upload && (
                <div className="flex gap-1">
                  {upload.stage === "failed" && (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-6"
                      aria-label={t("issue.attachment.retry")}
                      onClick={upload.retry}
                    >
                      <RotateCw aria-hidden />
                    </Button>
                  )}
                  {upload.stage === "uploading" && (
                    <LoaderCircle
                      aria-hidden
                      className="size-4 animate-spin text-muted-foreground"
                    />
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <AttachmentViewer
        context={props.context}
        items={previewable}
        index={viewing}
        onIndex={setViewing}
      />
      <Dialog
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(undefined)}
      >
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{t("issue.attachment.removeTitle")}</DialogTitle>
            <DialogDescription>
              {t("issue.attachment.removeBody", {
                name: removing?.name ?? "",
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRemoving(undefined)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (removing) props.onRemove(removing);
                setRemoving(undefined);
              }}
            >
              {t("issue.attachment.removeConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** A card's "⋯" menu: add to the description, copy as Markdown, download, remove. */
function AttachmentMenu(props: {
  documentId: string;
  attachment: Attachment;
  editable: boolean;
  onAddToDescription?: (markdown: string) => boolean;
  onRemove: () => void;
}) {
  const client = useAttachments();
  const { attachment, onAddToDescription } = props;
  const markdown = attachmentMarkdown(
    attachment.name,
    attachment.ref,
    attachment.mimeType,
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className="size-6 shrink-0"
          aria-label={t("issue.attachment.actions", { name: attachment.name })}
        >
          <Ellipsis aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {onAddToDescription && (
          <DropdownMenuItem
            onSelect={() =>
              onAddToDescription(markdown)
                ? toast(t("issue.attachment.added"))
                : toast.error(t("issue.attachment.addFailed"))
            }
          >
            <TextCursorInput aria-hidden />
            {t("issue.attachment.addToDescription")}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onSelect={() =>
            void navigator.clipboard
              .writeText(markdown)
              .then(() => toast(t("issue.copied")))
          }
        >
          <Copy aria-hidden />
          {t("issue.attachment.copyMarkdown")}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!client}
          onSelect={() =>
            void client?.saveAttachment(
              {
                documentId: props.documentId,
                ref: attachment.ref,
              },
              { fileName: attachment.name, mimeType: attachment.mimeType },
            )
          }
        >
          <Download aria-hidden />
          {t("issue.attachment.downloadItem")}
        </DropdownMenuItem>
        {props.editable && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={props.onRemove}>
              <Trash2 aria-hidden />
              {t("issue.attachment.removeItem")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Thumbnail(props: { documentId: string; attachment: Attachment }) {
  const { url } = useAttachmentPreview({
    documentId: props.documentId,
    ref: props.attachment.ref,
  });
  if (!url)
    return (
      <div className="flex h-[110px] items-center justify-center text-[11px] text-muted-foreground">
        {t("issue.attachment.loading")}
      </div>
    );
  return (
    <img
      src={url}
      alt={props.attachment.name}
      draggable={false}
      className="h-[110px] w-full rounded-sm object-cover"
    />
  );
}
