import {
  Check,
  File as AnyFile,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Presentation,
  RotateCw,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select.js";
import { kindOf, type FileKind } from "../../files/file-kinds.js";
import { isImage, isVideo } from "../../files/files.js";
import type { Size } from "../../files/smaller/types.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import {
  attachAsIs,
  chooseSize,
  MOST_FILES,
  removeUpload,
  tryAgain,
  type Tray,
  type Upload,
} from "./uploads.js";
import {
  choicesOf,
  heard,
  isTooLarge,
  sizeName,
  sizesOf,
  stateOf,
} from "./upload-words.js";

/** What a finger needs, on a phone. */
const TOUCH = "max-md:min-h-11";

const ICONS: Record<FileKind, [LucideIcon, string]> = {
  pdf: [FileText, "text-destructive-text"],
  word: [FileText, "text-primary"],
  sheets: [FileSpreadsheet, "text-health-on-track"],
  table: [FileSpreadsheet, "text-health-on-track"],
  slides: [Presentation, "text-priority-high"],
  archive: [FileArchive, "text-priority-medium"],
  page: [FileCode, "text-priority-urgent"],
  text: [FileCode, "text-muted-foreground"],
  markdown: [FileText, "text-muted-foreground"],
  picture: [FileImage, "text-primary"],
  video: [FileVideo, "text-primary"],
  audio: [FileAudio, "text-primary"],
  old: [FileText, "text-muted-foreground"],
};

function Preview({ upload }: { upload: Upload }) {
  const { previewUrl, name, type } = upload;
  if (previewUrl && isImage(type))
    return <img src={previewUrl} alt="" className="size-full object-cover" />;
  if (previewUrl && isVideo(type))
    return (
      <video
        src={`${previewUrl}#t=0.5`}
        preload="metadata"
        playsInline
        muted
        tabIndex={-1}
        className="size-full object-cover"
      />
    );
  const kind = kindOf({ fileName: name, mimeType: type });
  const [Icon, color] = kind ? ICONS[kind] : [AnyFile, "text-muted-foreground"];
  return <Icon aria-hidden className={cn("size-9", color)} />;
}

function Progress({ upload }: { upload: Upload }) {
  const { status, progress, name } = upload;
  if (status !== "making" && status !== "uploading" && status !== "adding")
    return null;
  return (
    <span
      role="progressbar"
      aria-label={t("uploads.heard", { name, what: stateOf(upload) ?? "" })}
      aria-valuenow={Math.round(progress * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      className="absolute inset-x-2 bottom-2 h-1.5 overflow-hidden rounded-full bg-background/80"
    >
      <span
        className="block h-full rounded-full bg-primary motion-safe:transition-[width]"
        style={{ width: `${Math.max(4, progress * 100)}%` }}
      />
    </span>
  );
}

function SizeChoice({ upload }: { upload: Upload }) {
  const choices = choicesOf(upload);
  if (choices.length === 0 || !upload.chosen) return null;
  return (
    <Select
      value={upload.chosen}
      onValueChange={(size) => chooseSize(upload.key, size as Size)}
    >
      <SelectTrigger
        size="sm"
        aria-label={t("uploads.size.label", { name: upload.name })}
        className={cn("w-full px-2 text-xs", TOUCH)}
      >
        <SelectValue>{sizeName(upload.chosen, upload)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {choices.map((size) => (
          <SelectItem
            key={size}
            value={size}
            disabled={isTooLarge(size, upload) && size !== upload.chosen}
            className={TOUCH}
          >
            {sizeName(size, upload)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** One file: its picture, what is happening with it, and what one can do. */
function Tile({ upload, staysUp }: { upload: Upload; staysUp: boolean }) {
  const { key, name, status, error, help, note } = upload;
  const isStuck = status === "error" || status === "asks";
  const isDone = status === "done";
  const state = isDone && staysUp ? null : stateOf(upload);
  return (
    <li
      data-upload={name}
      data-status={status}
      className={cn(
        "relative flex shrink-0 flex-col gap-1 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200",
        isStuck ? "w-56" : "w-40",
        isDone &&
          !staysUp &&
          "motion-safe:animate-out motion-safe:fade-out-0 motion-safe:delay-700 motion-safe:duration-500 motion-safe:fill-mode-forwards",
      )}
    >
      <div className="relative flex h-24 items-center justify-center overflow-hidden rounded-md bg-muted">
        <span
          className={cn(
            "flex size-full items-center justify-center",
            (isStuck || status === "waits") && "opacity-40",
          )}
        >
          <Preview upload={upload} />
        </span>
        <Progress upload={upload} />
        {isDone && (
          <span className="absolute inset-0 flex items-center justify-center bg-background/40 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-75">
            <span className="flex size-8 items-center justify-center rounded-full bg-primary text-primary-foreground">
              <Check aria-hidden className="size-5" />
            </span>
          </span>
        )}
      </div>
      {status !== "adding" && !(isDone && !staysUp) && (
        <button
          type="button"
          aria-label={t("uploads.remove", { name })}
          title={t("uploads.remove", { name })}
          onClick={() => removeUpload(key)}
          className="group absolute end-0 top-0 flex size-8 items-center justify-center rounded-md outline-none max-md:size-11"
        >
          <span className="flex size-6 items-center justify-center rounded-full border bg-background text-muted-foreground group-hover:text-foreground group-focus-visible:ring-[3px] group-focus-visible:ring-ring/50">
            <X aria-hidden className="size-3.5" />
          </span>
        </button>
      )}
      <p className="truncate text-xs font-medium" title={name}>
        {name}
      </p>
      {isStuck ? (
        <p className="flex gap-1.5 text-xs text-destructive-text">
          <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 wrap-anywhere">
            {status === "asks" ? t("uploads.asks") : error}
          </span>
        </p>
      ) : (
        state && (
          <p className="text-xs text-muted-foreground tabular-nums">{state}</p>
        )
      )}
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
      <p className="text-xs text-muted-foreground tabular-nums">
        {sizesOf(upload)}
      </p>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {(!isDone || staysUp) && <SizeChoice upload={upload} />}
      {status === "asks" && (
        <Button
          size="sm"
          variant="outline"
          className={TOUCH}
          onClick={() => attachAsIs(key)}
        >
          {t("uploads.asks.anyway")}
        </Button>
      )}
      {upload.canRetry && (
        <Button
          size="sm"
          variant="outline"
          className={TOUCH}
          aria-label={t("uploads.again.name", { name })}
          onClick={() => tryAgain(key)}
        >
          <RotateCw aria-hidden />
          {t("uploads.again")}
        </Button>
      )}
    </li>
  );
}

/** Says what changed last. */
function Spoken({ uploads }: { uploads: readonly Upload[] }) {
  const said = useRef(new Map<string, string>());
  const [words, setWords] = useState("");
  useEffect(() => {
    const fresh = uploads.flatMap((upload) => {
      const now = heard(upload);
      if (!now || said.current.get(upload.key) === now) return [];
      said.current.set(upload.key, now);
      return [now];
    });
    if (fresh.length > 0) setWords(fresh.join(". "));
  }, [uploads]);
  return (
    <p role="status" className="sr-only">
      {words}
    </p>
  );
}

/** "2 of 5 files are up": nothing for one file, whose tile says it all. */
export function upOf({ uploads, left }: Tray): string | null {
  const count = uploads.length + left;
  if (count < 2 || uploads.length === 0) return null;
  const up = left + uploads.filter(({ status }) => status === "done").length;
  return t("uploads.upOf", { up, count });
}

/** Which files found no room on the issue. */
export function LeftOut(props: {
  tray: Tray;
  onDismiss: () => void;
  className?: string;
}) {
  const names = props.tray.leftOut ?? [];
  if (names.length === 0) return null;
  return (
    <p
      role="alert"
      className={cn(
        "flex items-start gap-2 text-xs text-destructive-text",
        props.className,
      )}
    >
      <span className="min-w-0 flex-1 wrap-anywhere">
        {t("uploads.full", {
          max: MOST_FILES,
          count: names.length,
          names: names.join(", "),
        })}
      </span>
      <Button
        size="icon-xs"
        variant="ghost"
        className="max-md:size-11"
        aria-label={t("uploads.dismiss")}
        onClick={props.onDismiss}
      >
        <X aria-hidden />
      </Button>
    </p>
  );
}

/** The files under way as a row of tiles: sideways on a phone, wrapped on a computer. */
export function UploadTray(props: {
  tray: Tray;
  /** Files that are up stay, until the issue they are for is created. */
  staysUp?: boolean;
  className?: string;
}) {
  const { uploads } = props.tray;
  const all = upOf(props.tray);
  return (
    <div className={cn("flex flex-col gap-2", props.className)}>
      <Spoken uploads={uploads} />
      <ul
        aria-label={t("uploads.list")}
        className="flex gap-3 overflow-x-auto overscroll-x-contain md:max-h-96 md:flex-wrap md:overflow-x-hidden md:overflow-y-auto"
      >
        {uploads.map((upload) => (
          <Tile
            key={upload.key}
            upload={upload}
            staysUp={props.staysUp ?? false}
          />
        ))}
      </ul>
      {all && (
        <p className="text-xs text-muted-foreground tabular-nums">{all}</p>
      )}
    </div>
  );
}
