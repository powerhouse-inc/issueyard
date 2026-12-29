/** How each kind of file looks and what it is called, on cards and in the viewer. */
import {
  File,
  FileArchive,
  FileCode,
  FileImage,
  FileMusic,
  FilePlay,
  FileSpreadsheet,
  FileText,
  Presentation,
  type LucideIcon,
} from "lucide-react";
import { cn } from "../../lib/utils.js";
import { t, type MessageKey } from "../../strings/index.js";
import type { FileKind } from "../file-kinds.js";
import {
  extensionLabel,
  kindOfAttachment,
  type ShownAttachment,
} from "./attachment.js";

const KINDS: Record<FileKind | "other", [LucideIcon, string, MessageKey]> = {
  picture: [FileImage, "text-file-picture", "files.kind.picture"],
  video: [FilePlay, "text-file-video", "files.kind.video"],
  audio: [FileMusic, "text-file-sound", "files.kind.audio"],
  pdf: [FileText, "text-file-pdf", "files.kind.pdf"],
  word: [FileText, "text-file-word", "files.kind.word"],
  sheets: [FileSpreadsheet, "text-file-table", "files.kind.sheets"],
  table: [FileSpreadsheet, "text-file-table", "files.kind.table"],
  slides: [Presentation, "text-file-slides", "files.kind.slides"],
  markdown: [FileText, "text-muted-foreground", "files.kind.markdown"],
  text: [FileCode, "text-file-code", "files.kind.text"],
  page: [FileCode, "text-file-page", "files.kind.page"],
  archive: [FileArchive, "text-file-archive", "files.kind.archive"],
  old: [FileText, "text-muted-foreground", "files.kind.old"],
  other: [File, "text-muted-foreground", "files.kind.other"],
};

const lookOf = (file: ShownAttachment) =>
  KINDS[kindOfAttachment(file) ?? "other"];

export function KindIcon(props: { file: ShownAttachment; className?: string }) {
  const [Icon, tone] = lookOf(props.file);
  return <Icon aria-hidden className={cn(tone, props.className)} />;
}

/** "PDF", "Word", "ZIP": the kind, or the ending where the kind says less. */
export function kindLabel(file: ShownAttachment): string {
  const kind = kindOfAttachment(file);
  const byEnding =
    kind === null || kind === "text" || kind === "table" || kind === "archive";
  return (byEnding && extensionLabel(file.name)) || t(lookOf(file)[2]);
}

/** A kind as an icon over its name, where there is nothing of the file to see. */
export function KindTile(props: { file: ShownAttachment; note?: string }) {
  return (
    <span className="flex size-full flex-col items-center justify-center gap-1.5 bg-background px-2 text-center">
      <KindIcon file={props.file} className="size-8" />
      <span className="text-[11px] leading-4 font-medium text-foreground">
        {kindLabel(props.file)}
      </span>
      {props.note && (
        <span className="text-[11px] leading-4 text-muted-foreground">
          {props.note}
        </span>
      )}
    </span>
  );
}
