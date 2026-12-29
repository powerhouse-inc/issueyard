import { FilePlus2, LoaderCircle, Paperclip } from "lucide-react";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import {
  hasFiles,
  useFilesOver,
  useIsOnScreen,
  usePastedFiles,
} from "./file-drop.js";
import { LeftOut, UploadTray, upOf } from "./upload-tray.js";
import { stateOf } from "./upload-words.js";
import { dismissNotice, useTray, type Tray } from "./uploads.js";

/**
 * Where files are added to an issue, the same on its page, in the new-issue
 * window and on a plan: one slim bar to drop on, to paste to or to choose
 * from, and above it, in the same box, the files on their way up. It lies on
 * `root`, which takes files wherever they are let go on it (`takesFiles`).
 */
export function AttachmentBox(props: {
  documentId: string;
  /** Shows the files of this place only, instead of the issue's own. */
  place?: string;
  /** Takes files; without it the bar says that attaching needs a connection. */
  onFiles: ((files: File[]) => void) | undefined;
  root: HTMLElement | null;
  /** Files that are up stay, until the issue they are for is created. */
  staysUp?: boolean;
}) {
  const { onFiles, root } = props;
  const [box, setBox] = useState<HTMLElement | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const tray = useTray(props.documentId, props.place);
  const isOnScreen = useIsOnScreen(box);
  const isDragging = useFilesOver(root) && onFiles !== undefined;
  usePastedFiles(root, onFiles);
  const hasTray = tray.uploads.length > 0;
  return (
    <div
      ref={setBox}
      data-slot="attachment-box"
      className="relative rounded-lg border border-field-edge/50 bg-field text-sm"
    >
      <LeftOut
        tray={tray}
        onDismiss={() => dismissNotice(props.documentId, props.place)}
        className="border-b px-3 py-2"
      />
      {hasTray && (
        <UploadTray
          tray={tray}
          staysUp={props.staysUp}
          className="border-b p-3"
        />
      )}
      <button
        type="button"
        disabled={!onFiles}
        onClick={() => input.current?.click()}
        className={cn(
          "flex min-h-10 w-full items-center gap-2 px-3 py-2 text-start text-muted-foreground outline-none enabled:cursor-pointer enabled:hover:bg-accent enabled:hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 max-md:min-h-11",
          hasTray || tray.leftOut?.length ? "rounded-b-lg" : "rounded-lg",
        )}
      >
        <Paperclip aria-hidden className="size-4 shrink-0" />
        {onFiles ? (
          <>
            <span className="max-md:hidden">{t("uploads.bar")}</span>
            <span className="md:hidden">{t("uploads.bar.touch")}</span>
          </>
        ) : (
          <span>{t("issue.attachment.offline")}</span>
        )}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        disabled={!onFiles}
        aria-label={t("issue.add.attach")}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length > 0) onFiles?.(files);
        }}
      />
      {isDragging && isOnScreen && (
        <DropArea className="absolute inset-x-0 top-0 z-20 h-full" />
      )}
      {root &&
        !isOnScreen &&
        (isDragging || hasTray) &&
        createPortal(
          // A layer over the whole of `root` that takes no room: what is in it
          // stays at the upper edge of the part one sees, away from the
          // comment field, which takes files itself.
          <div className="pointer-events-none absolute inset-0 z-20">
            <div className="sticky top-14 flex justify-center">
              {isDragging ? (
                <DropArea className="w-full elevation-overlay" />
              ) : (
                <UnderWay
                  tray={tray}
                  onShow={() => box?.scrollIntoView({ block: "center" })}
                />
              )}
            </div>
          </div>,
          root,
        )}
    </div>
  );
}

/** Shows while files are over the window. What is let go on it goes to `root`. */
function DropArea({ className }: { className: string }) {
  const [isOver, setIsOver] = useState(false);
  return (
    <div
      data-slot="drop-area"
      data-over={isOver || undefined}
      onDragEnter={(event) => hasFiles(event) && setIsOver(true)}
      onDragLeave={() => setIsOver(false)}
      className={cn(
        "pointer-events-auto min-h-28 rounded-lg bg-background motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150",
        className,
      )}
    >
      <div
        className={cn(
          "pointer-events-none flex size-full min-h-28 flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed border-primary px-4 text-center font-medium",
          isOver ? "bg-primary/20" : "bg-primary/5",
        )}
      >
        <FilePlus2 aria-hidden className="size-5 text-primary" />
        <p>{isOver ? t("uploads.drop.over") : t("uploads.drop")}</p>
      </div>
    </div>
  );
}

/** What is under way, while the box itself is out of sight. */
function UnderWay({ tray, onShow }: { tray: Tray; onShow: () => void }) {
  const stuck = tray.uploads.find(
    ({ status }) => status === "error" || status === "asks",
  );
  const [first] = tray.uploads;
  const words = stuck
    ? t("uploads.heard", {
        name: stuck.name,
        what: stuck.error ?? t("uploads.asks"),
      })
    : (upOf(tray) ??
      t("uploads.heard", { name: first.name, what: stateOf(first) ?? "" }));
  return (
    <button
      type="button"
      onClick={onShow}
      title={t("uploads.show")}
      className="pointer-events-auto flex min-h-9 max-w-full items-center gap-2 rounded-full border bg-popover px-4 text-xs text-popover-foreground tabular-nums outline-none elevation-overlay hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 max-md:min-h-11"
    >
      {!stuck && (
        <LoaderCircle
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground motion-safe:animate-spin"
        />
      )}
      <span className="truncate">{words}</span>
    </button>
  );
}
