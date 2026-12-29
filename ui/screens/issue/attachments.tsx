import { useAttachments } from "@powerhousedao/reactor-browser";
import {
  Copy,
  Download,
  Ellipsis,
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
import { formatBytes } from "../../files/files.js";
import { kindOfAttachment } from "../../files/view/attachment.js";
import { useDownload } from "../../files/view/download.js";
import { KindTile } from "../../files/view/kinds.js";
import { SoundPlayer } from "../../files/view/media.js";
import { Preview } from "../../files/view/preview.js";
import { TryAgain } from "../../files/view/status.js";
import { useBytesOnce } from "../../files/view/use-file.js";
import { ATTACHMENT_DRAG } from "../../lib/attachment-drag.js";
import type { IssueState } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { attachmentMarkdown, usePending } from "./attach.js";
import { AttachmentViewer } from "./attachment-viewer.js";
import type { MarkdownContext } from "./markdown.js";

type Attachment = IssueState["attachments"][number];

/**
 * The Attachments section: each file as its picture, still, player, page,
 * first lines or kind, with its name and size. A card opens the viewer, drags
 * into a description, comment or plan as its Markdown, and its "⋯" menu names
 * every action.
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
  const once = useBytesOnce(documentId);
  const { download, question } = useDownload();
  const [removing, setRemoving] = useState<Attachment>();
  const [viewing, setViewing] = useState<number | null>(null);
  if (props.attachments.length === 0) return null;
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
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,12rem)]">
        {props.attachments.map((attachment, index) => {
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
              className="flex min-w-0 cursor-grab flex-col gap-1 rounded-md bg-muted p-2 active:cursor-grabbing"
            >
              <Card
                documentId={documentId}
                attachment={attachment}
                onView={() => setViewing(index)}
              />
              <div className="flex items-center gap-1">
                <span
                  className="min-w-0 flex-1 truncate text-xs"
                  title={attachment.name}
                >
                  {attachment.name}
                </span>
                <AttachmentMenu
                  attachment={attachment}
                  editable={props.editable}
                  onAddToDescription={props.onAddToDescription}
                  onDownload={() =>
                    download(attachment.name, () => once(attachment.ref))
                  }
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
                    : formatBytes(attachment.sizeBytes)}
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
        items={props.attachments}
        index={viewing}
        onIndex={setViewing}
      />
      {question}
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
  attachment: Attachment;
  editable: boolean;
  onAddToDescription?: (markdown: string) => boolean;
  onDownload: () => void;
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
          className="size-6 shrink-0 max-md:-me-2 max-md:size-11"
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
        <DropdownMenuItem disabled={!client} onSelect={props.onDownload}>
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

/** The upper part of a card: what the file looks like. It opens the viewer. */
function Card(props: {
  documentId: string;
  attachment: Attachment;
  onView: () => void;
}) {
  const { documentId, attachment } = props;
  const isSound = kindOfAttachment(attachment) === "audio";
  return (
    <div className="relative flex h-[110px] flex-col overflow-hidden rounded-sm bg-background">
      <button
        type="button"
        className="relative min-h-0 w-full flex-1 cursor-pointer overflow-hidden rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
        aria-label={t("issue.attachment.view", { name: attachment.name })}
        onClick={props.onView}
      >
        {isSound ? (
          <KindTile file={attachment} />
        ) : (
          <Preview documentId={documentId} file={attachment} />
        )}
      </button>
      {isSound ? (
        <SoundPlayer
          documentId={documentId}
          file={attachment}
          className="shrink-0 p-1"
        />
      ) : (
        <TryAgain
          file={attachment}
          className="absolute inset-x-0 bottom-1.5 mx-auto w-fit"
        />
      )}
    </div>
  );
}
