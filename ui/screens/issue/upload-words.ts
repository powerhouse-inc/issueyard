/** What a tile says of its file, in words. */
import { kindOf } from "../../files/file-kinds.js";
import { formatBytes } from "../../files/files.js";
import type { Size } from "../../files/smaller/types.js";
import { t } from "../../strings/index.js";
import type { Upload } from "./uploads.js";

/** Plainly, and not more exactly than one can know. */
export function leftIn(seconds: number): string {
  if (seconds < 8) return t("uploads.left.few");
  const tens = Math.ceil(seconds / 10) * 10;
  if (tens < 60) return t("uploads.left.seconds", { count: tens });
  return t("uploads.left.minutes", {
    count: Math.max(1, Math.round(seconds / 60)),
  });
}

const percent = (part: number) => Math.round(part * 100);

function making({ chosen, progress, doing, left }: Upload): string {
  if (doing === "waits") return t("uploads.waits");
  const what = t(
    doing === "looks"
      ? "uploads.looks"
      : chosen === "original"
        ? "uploads.preparing"
        : "uploads.making",
  );
  const withPart =
    progress > 0
      ? t("uploads.part", { what, percent: percent(progress) })
      : what;
  return left === undefined || doing === "looks"
    ? withPart
    : t("uploads.withLeft", { what: withPart, left: leftIn(left) });
}

function sizeOf({ was, size, lowered }: Upload): string {
  const now = formatBytes(size);
  const sizes = was
    ? t("uploads.sizes", { was: formatBytes(was), size: now })
    : now;
  return lowered ? t("uploads.lowered", { size: sizes, lowered }) : sizes;
}

/** What is happening with a file; null once its size says enough. */
export function stateOf(upload: Upload): string | null {
  switch (upload.status) {
    case "waits":
      return t("uploads.waits");
    case "making":
      return making(upload);
    case "uploading":
      return t("uploads.uploading", { percent: percent(upload.progress) });
    case "adding":
      return t("uploads.adding");
    case "done":
      return t("uploads.done");
    default:
      return null;
  }
}

/** Its size, and what it was before: nothing while that isn't known yet. */
export const sizesOf = (upload: Upload): string | null =>
  upload.status === "making" ? formatBytes(upload.size) : sizeOf(upload);

/** What a screen reader hears: once for each step, not for each percent. */
export function heard(upload: Upload): string {
  const { name, status, was, size, error, help } = upload;
  const says = (what: string) => t("uploads.heard", { name, what });
  if (status === "making") return says(t("uploads.making"));
  if (status === "asks") return says(t("uploads.asks"));
  if (status === "error") return says([error, help].filter(Boolean).join(" "));
  if (status !== "done") return "";
  const ready = was
    ? t("uploads.heard.smaller", {
        name,
        was: formatBytes(was),
        size: formatBytes(size),
      })
    : t("uploads.heard.ready", { name, size: formatBytes(size) });
  return upload.note ? `${ready}. ${upload.note}` : ready;
}

const VIDEO_SIZES = {
  hd: "uploads.size.hd",
  small: "uploads.size.small",
  smallest: "uploads.size.smallest",
} as const;

/** What a size is called, with how large the file gets in it. */
export function sizeName(size: Size, upload: Upload): string {
  if (size === "original")
    return t(
      upload.originalTooLarge
        ? "uploads.size.originalTooLarge"
        : "uploads.size.original",
    );
  if (kindOf({ fileName: upload.name, mimeType: upload.type }) !== "video")
    return t("uploads.size.picture");
  const name = t(VIDEO_SIZES[size]);
  const about = upload.about?.[size];
  // What was chosen says how it turned out by itself.
  if (size === upload.chosen || about === undefined) return name;
  return about === null
    ? t("uploads.size.tooLarge", { size: name })
    : t("uploads.size.about", { size: name, bytes: formatBytes(about) });
}

export const isTooLarge = (size: Size, upload: Upload): boolean =>
  size === "original"
    ? upload.originalTooLarge === true
    : upload.about?.[size] === null;

/** What someone can choose from; none while there is no choice. */
export function choicesOf(upload: Upload): Size[] {
  const { status, chosen, sizes } = upload;
  if (!chosen || status === "asks" || status === "adding") return [];
  // Before it is made, what it can be isn't known yet; the original always is.
  const all = [
    ...new Set(sizes ?? (status === "making" ? [chosen, "original"] : [])),
  ] as Size[];
  if (all.length < 2) return [];
  // Nothing is left to choose.
  if (status === "error" && all.every((size) => isTooLarge(size, upload)))
    return [];
  return all;
}
