/** An attachment as the previews and the viewer need it, and what kind of file it is. */
import { HTML_PREVIEW_MAX } from "../../screens/issue/html-preview.js";
import { canOpen, kindOf, type FileKind } from "../file-kinds.js";
import { extensionOf } from "../files.js";

export type ShownAttachment = {
  ref: string;
  name: string;
  mimeType: string;
  sizeBytes?: number;
};

export const named = ({ name, mimeType, sizeBytes = 0 }: ShownAttachment) => ({
  fileName: name,
  mimeType,
  sizeBytes,
});

export const kindOfAttachment = (attachment: ShownAttachment) =>
  kindOf(named(attachment));

/** Whether the viewer shows what is in it; of any other file it says that it can't. */
export const isShown = (attachment: ShownAttachment): boolean =>
  canOpen(named(attachment)) &&
  !(
    kindOfAttachment(attachment) === "page" &&
    (attachment.sizeBytes ?? 0) > HTML_PREVIEW_MAX
  );

/** What a text shows in place: `![name](attachment://…)`. */
export const isMedia = (kind: FileKind | null) =>
  kind === "picture" || kind === "video" || kind === "audio";

/** A file's ending as a label; a long one says nothing at a glance. */
export function extensionLabel(name: string): string {
  const extension = extensionOf(name);
  return extension.length <= 5 ? extension.toUpperCase() : "";
}
