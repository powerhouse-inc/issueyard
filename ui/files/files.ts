/**
 * Files in the app: what a file is, how big to show it, and the object URLs
 * of files already loaded, kept by content so the same bytes load once.
 */

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** The videos that a browser plays by itself. */
// The types a browser shows by itself.
export const isImage = (mime: string) =>
  /^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(mime);
export const isVideo = (mime: string) =>
  /^video\/(mp4|webm|ogg|quicktime)$/.test(mime);
export const isAudio = (mime: string) =>
  /^audio\/(mpeg|mp4|ogg|wav|webm|aac|flac|x-wav)$/.test(mime);

/** Letters that nobody sees and that turn others around: `exe.fdp` reads as `pdf.exe`. */
const TURNING = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** A name as it is written, whatever is in it to make it look like another one. */
export const plainName = (name: string): string => name.replace(TURNING, "");

/** A file name's extension, lower case, without the dot. */
export function extensionOf(fileName: string): string {
  // Windows drops dots and spaces at the end: `setup.exe.` is a program there.
  const name = plainName(fileName).replace(/[.\s]+$/, "");
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

// Files that run code when opened: programs, installers, scripts, shortcuts,
// disk images and Office files with macros.
const RISKY = new Set(
  (
    "exe msi msix msp bat cmd com scr pif cpl dll sys ps1 psm1 vbs vbe js jse " +
    "wsf wsh hta jar apk app dmg pkg deb rpm sh run bin lnk url reg iso img " +
    "vhd vhdx docm xlsm pptm dotm xltm potm"
  ).split(" "),
);

/** Whether opening the file could run code, so the app asks before downloading it. */
export function isRisky(fileName: string): boolean {
  return RISKY.has(extensionOf(fileName));
}

/** The size to show a picture at: its own, scaled down to fit the box. */
export function fitBox(
  width: number | null,
  height: number | null,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  if (!width || !height)
    return { width: maxWidth, height: Math.round(maxWidth * 0.6) };
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale),
  };
}

// ── loaded files ───────────────────────────────────────────────────────────

/** Of what nobody looks at, the latest are kept, up to so many bytes. */
const MAX_BYTES = 96 * 1024 * 1024;
const MAX_URLS = 120;
export type Still = { url: string; seconds: number };
type Loaded = {
  url: Promise<string>;
  bytes: number;
  still?: Still;
};
const urls = new Map<string, Loaded>();
/** Files someone looks at right now, and in how many places. */
const held = new Map<string, number>();

/** Lets go of the oldest while there is too much, but of none on show. */
function tidy(): void {
  let bytes = 0;
  for (const file of urls.values()) bytes += file.bytes;
  for (const [ref, file] of urls) {
    if (urls.size <= MAX_URLS && bytes <= MAX_BYTES) return;
    if (held.has(ref)) continue;
    urls.delete(ref);
    bytes -= file.bytes;
    if (!file.still)
      void file.url.then((u) => URL.revokeObjectURL(u)).catch(() => undefined);
  }
}

function keep(ref: string, file: Loaded): Promise<string> {
  urls.delete(ref);
  urls.set(ref, file);
  tidy();
  return file.url;
}

/** Stills share the files' limits. Their data URLs need no revocation. */
export function cachedStill(key: string) {
  const file = urls.get(key);
  if (file?.still) void keep(key, file);
  return file?.still;
}

export function keepStill(key: string, still: Still) {
  void keep(key, {
    url: Promise.resolve(still.url),
    bytes: still.url.length,
    still,
  });
}

/** Whether a file is here already, or on its way. */
export const hasFile = (ref: string): boolean => urls.has(ref);

/** Keeps a file's URL good until the returned call, whatever else loads. */
export function holdFile(ref: string): () => void {
  held.set(ref, (held.get(ref) ?? 0) + 1);
  return () => {
    const others = (held.get(ref) ?? 1) - 1;
    if (others) held.set(ref, others);
    else {
      held.delete(ref);
      tidy();
    }
  };
}

/** Uses a local copy for a file just sent, so it shows before any download. */
export function seedFileUrl(ref: string, objectUrl: string): void {
  void keep(ref, { url: Promise.resolve(objectUrl), bytes: 0 });
}

/** The object URL of a file's bytes, loading them once per content. */
export function fileUrl(
  ref: string,
  load: () => Promise<Blob>,
  display: (blob: Blob) => string | Promise<string> = (blob) =>
    URL.createObjectURL(blob),
): Promise<string> {
  const known = urls.get(ref);
  if (known) return keep(ref, known);
  const file: Loaded = {
    bytes: 0,
    url: load().then((blob) => {
      file.bytes = blob.size;
      return display(blob);
    }),
  };
  // A failed load is forgotten, so the next look tries again.
  file.url.then(tidy, () => {
    if (urls.get(ref) === file) urls.delete(ref);
  });
  return keep(ref, file);
}

/** Hands a file to the browser as a download under its name. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
