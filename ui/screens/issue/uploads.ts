/**
 * The files on their way to an issue: looked into and made smaller, hashed,
 * uploaded, and only then attached, so nobody ever sees an attachment whose
 * bytes aren't there. Taken over from Power Chat. The state belongs to the
 * page and is kept by document id: files go on while someone looks at
 * another issue, and two issues' files never mix.
 */
import { useSyncExternalStore } from "react";
import { newId } from "../../lib/dispatch.js";
import { errorCodeOf, knownSentence } from "../../lib/errors.js";
import { kindOf } from "../../files/file-kinds.js";
import {
  formatBytes,
  hasFile,
  isAudio,
  isImage,
  isVideo,
  seedFileUrl,
} from "../../files/files.js";
import { seedBytes } from "../../files/view/bytes.js";
import type {
  About,
  Outcome,
  Progress,
  Size,
} from "../../files/smaller/types.js";
import { t } from "../../strings/index.js";
import type { AttachmentService, Prepared } from "./attach.js";

export const IMAGE_MAX = 10 * 1024 * 1024;
export const FILE_MAX = 50 * 1024 * 1024;
/** So many attachments an issue holds (05 "Attachments"). */
export const MOST_FILES = 100;
/** So many are made smaller or go up at a time. */
const AT_ONCE = 2;
/** How long a tile keeps its tick before the file is only a card. */
export const TICK_MS = 1200;

/** What an `ADD_ATTACHMENT` says of a file that is up. */
export type Attached = Pick<
  Prepared,
  "ref" | "name" | "mimeType" | "sizeBytes"
>;

export type Upload = {
  key: string;
  name: string;
  size: number;
  type: string;
  /** What it was before it was made smaller. */
  was?: number;
  /** A local preview of a picture or a video. */
  previewUrl: string | null;
  /** While it "asks", its place can't be taken out, and someone has to decide. */
  status:
    | "waits"
    | "making"
    | "asks"
    | "uploading"
    | "adding"
    | "done"
    | "error";
  /** 0 to 1. */
  progress: number;
  /** While it is made: what for, before that, and the seconds that are left. */
  doing?: Progress["doing"];
  left?: number;
  error?: string;
  /** What helps against that. */
  help?: string;
  /** Trying the same again may work. */
  canRetry?: boolean;
  /** What was asked for, and what it can be, if there is a choice. */
  chosen?: Size;
  sizes?: Size[];
  /** How large it gets in each size, where that is known. */
  about?: About;
  originalTooLarge?: boolean;
  /** Why it isn't smaller. */
  note?: string;
  /** What had to be lowered so that it fits. */
  lowered?: string;
  /** Once it is up. */
  attached?: Attached;
};

/** What one box, or one comment field, shows. */
export type Tray = {
  uploads: readonly Upload[];
  /** Files that are up and have left the list, since it was last empty. */
  left: number;
  /** The names of files that found no room. */
  leftOut?: readonly string[];
};

export type AddOptions = {
  documentId: string;
  /** The field that took them; without one, the issue's own box shows them. */
  place?: string;
  service: AttachmentService;
  /** The document whose server takes the bytes, while `documentId` isn't one yet. */
  storeWith?: string;
  /** How many the issue holds already. */
  held?: number;
  /** Attaches a file that is up. Without it the file stays in the list. */
  attach?: (file: Attached) => Promise<void>;
};

type Job = AddOptions & {
  key: string;
  /** The file as it was picked, for another size. */
  file: File;
  size: Size;
  /** Goes up as it is, with its place: someone said so. */
  isAsIs?: boolean;
  controller: AbortController;
  isUp?: Attached;
  isAdding?: boolean;
  settle: (file: Attached | null) => void;
};
type Run = { job: Job; isMaking: boolean };

const NONE: Tray = { uploads: [], left: 0 };
const trays = new Map<string, Tray>();
const jobs = new Map<string, Job>();
const queue: Job[] = [];
const running = new Set<Run>();
/** Previews that became the page's own copy of an attachment stay alive. */
const kept = new Set<string>();
const listeners = new Set<() => void>();

const trayKey = (documentId: string, place = "") => `${documentId}\n${place}`;
const keyOfTray = (job: AddOptions) => trayKey(job.documentId, job.place);

export const trayOf = (documentId: string, place?: string): Tray =>
  trays.get(trayKey(documentId, place)) ?? NONE;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The files under way of a document, or of one of its comment fields. */
export const useTray = (documentId: string, place?: string): Tray =>
  useSyncExternalStore(subscribe, () => trayOf(documentId, place));

const isUnfinished = ({ status }: Upload) =>
  status !== "done" && status !== "error";

const askFirst = (event: BeforeUnloadEvent) => event.preventDefault();

function setTray(key: string, tray: Tray) {
  if (tray.uploads.length > 0) trays.set(key, tray);
  else if (tray.leftOut?.length)
    trays.set(key, { ...NONE, leftOut: tray.leftOut });
  else trays.delete(key);
  // Closing the page now would lose them.
  const isBusy = [...trays.values()].some((each) =>
    each.uploads.some(isUnfinished),
  );
  if (isBusy) window.addEventListener("beforeunload", askFirst);
  else window.removeEventListener("beforeunload", askFirst);
  for (const listener of listeners) listener();
}

const change = (key: string, by: (tray: Tray) => Partial<Tray>) => {
  const tray = trays.get(key) ?? NONE;
  setTray(key, { ...tray, ...by(tray) });
};

const update = (job: Job, next: Partial<Upload>) =>
  change(keyOfTray(job), ({ uploads }) => ({
    uploads: uploads.map((upload) =>
      upload.key === job.key ? { ...upload, ...next } : upload,
    ),
  }));

const release = (url: string | null | undefined) => {
  if (url && !kept.has(url)) URL.revokeObjectURL(url);
};

/** Takes a file off the list. */
function drop(job: Job, isUp: boolean) {
  jobs.delete(job.key);
  change(keyOfTray(job), ({ uploads, left }) => {
    release(uploads.find((upload) => upload.key === job.key)?.previewUrl);
    return {
      uploads: uploads.filter((upload) => upload.key !== job.key),
      left: left + (isUp ? 1 : 0),
    };
  });
}

/** Puts another picture on the tile, and lets go of the one before. */
function show(job: Job, file: File): string {
  const previewUrl = URL.createObjectURL(file);
  const { uploads } = trayOf(job.documentId, job.place);
  release(uploads.find((upload) => upload.key === job.key)?.previewUrl);
  update(job, { previewUrl });
  return previewUrl;
}

export const limitFor = (mimeType: string) =>
  /^image\//i.test(mimeType) ? IMAGE_MAX : FILE_MAX;

const kindOfFile = ({ name, type }: File) =>
  kindOf({ fileName: name, mimeType: type });

/** What a file may have in the end, going by its name where it has no type. */
const limitOf = (file: File) =>
  kindOfFile(file) === "picture" ? IMAGE_MAX : limitFor(file.type);

/**
 * Whether a file may be a picture or a video: then smaller/ looks into it.
 * Browsers name no type for some of them, such as HEIC on a PC.
 */
const mayBeMedia = ({ type }: File) =>
  type === "" ||
  type === "application/octet-stream" ||
  /^(image|video)\/(?!svg)/.test(type);

const isFilm = (file: File) => mayBeMedia(file) && kindOfFile(file) === "video";

/** The server refuses a file without a media type. */
const typed = (file: File) =>
  file.type
    ? file
    : new File([file], file.name, { type: "application/octet-stream" });

const tooLarge = (file: File, limit: number) =>
  t("uploads.error.tooLarge", {
    size: formatBytes(file.size),
    limit: formatBytes(limit),
    kind: limit === IMAGE_MAX ? "picture" : "file",
  });

/** What the tile shows after a file was looked into, and what goes up: nothing while `file` is null. */
function whatNext(
  file: File,
  outcome: Outcome,
): { next: Partial<Upload>; file: File | null } {
  const no = (error: string, more: Partial<Upload> = {}) => ({
    next: { status: "error" as const, error, ...more },
    file: null,
  });
  if (outcome.as === "no") {
    const { why, help, sizes, about } = outcome;
    return no(why, { help, sizes, about });
  }
  const ready = typed(outcome.as === "ready" ? outcome.file : file);
  const limit = outcome.as === "ready" ? limitFor(ready.type) : limitOf(ready);
  if (ready.size > limit) return no(tooLarge(ready, limit));
  if (outcome.as === "asks")
    return { next: { status: "asks", sizes: [] }, file: null };
  if (outcome.as === "other")
    return { next: { sizes: [], chosen: undefined }, file: ready };
  return {
    next: {
      name: ready.name,
      size: ready.size,
      type: ready.type,
      was: ready.size < file.size * 0.95 ? file.size : undefined,
      sizes: outcome.sizes,
      about: outcome.about,
      note: outcome.note,
      lowered: outcome.lowered,
    },
    file: ready,
  };
}

/** Null once nobody waits for it. */
async function smaller(job: Job): Promise<Outcome | null> {
  const { signal } = job.controller;
  try {
    const { makeSmaller } = await import("../../files/smaller/client.js");
    return await makeSmaller(
      { file: job.file, size: job.size, limit: limitOf(job.file), blocked: [] },
      {
        signal,
        onProgress: (now) => {
          if (!signal.aborted)
            update(job, {
              progress: now.part,
              doing: now.doing,
              left: now.left,
              ...(now.sizes ? { sizes: now.sizes, about: now.about } : {}),
            });
        },
      },
    );
  } catch (error) {
    if (signal.aborted) return null;
    // Without it nothing takes the place out, so nothing goes up unasked.
    console.warn("[issueyard] A file wasn't looked into:", error);
    return { as: "asks" };
  }
}

/** The file to upload, or null when it stops here and its tile says why. */
async function makeReady(job: Job): Promise<File | null> {
  if (job.isAsIs || !mayBeMedia(job.file)) {
    const ready = typed(job.file);
    const limit = limitOf(ready);
    if (ready.size <= limit) return ready;
    update(job, { status: "error", error: tooLarge(ready, limit) });
    return null;
  }
  update(job, { status: "making", chosen: job.size });
  const outcome = await smaller(job);
  if (job.controller.signal.aborted || !outcome) return null;
  const { next, file } = whatNext(job.file, outcome);
  update(job, next);
  return file;
}

async function upload(job: Job, file: File): Promise<Attached | null> {
  const { signal } = job.controller;
  update(job, { status: "uploading", progress: 0 });
  const isShown = isImage(file.type) || isVideo(file.type);
  const previewUrl = isShown ? show(job, file) : null;
  const prepared = await job.service.prepare(
    file,
    job.storeWith ?? job.documentId,
  );
  if (signal.aborted) return null;
  await prepared.upload((percent) => {
    if (!signal.aborted) update(job, { progress: Math.min(1, percent / 100) });
  }, signal);
  if (signal.aborted) return null;
  // Nobody here loads again what they just sent.
  seedBytes(prepared.ref, file);
  if ((previewUrl || isAudio(file.type)) && !hasFile(prepared.ref)) {
    const url = previewUrl ?? URL.createObjectURL(file);
    kept.add(url);
    seedFileUrl(prepared.ref, url);
  }
  const { ref, name, mimeType, sizeBytes } = prepared;
  return { ref, name, mimeType, sizeBytes };
}

const whyNot = (error: unknown): string => {
  if ((error as Error | undefined)?.name === "UploadTooLarge")
    return t("uploads.error.tooLargeHere");
  return (
    knownSentence(errorCodeOf(Object(error) as Error)) ??
    t("uploads.error.failed")
  );
};

/** A file that has a place among those under way. */
async function run(now: Run) {
  const { job } = now;
  const { signal } = job.controller;
  try {
    if (!job.isUp) {
      const file = await makeReady(job);
      if (signal.aborted || !file) return;
      now.isMaking = false;
      startNext();
      const isUp = await upload(job, file);
      if (!isUp) return;
      job.isUp = isUp;
    }
    if (job.attach) {
      update(job, { status: "adding", progress: 1 });
      job.isAdding = true;
      await job.attach(job.isUp).finally(() => (job.isAdding = false));
    }
    job.settle(job.isUp);
    update(job, { status: "done", progress: 1, attached: job.isUp });
    if (job.attach)
      setTimeout(() => jobs.has(job.key) && drop(job, true), TICK_MS);
  } catch (error) {
    if (!signal.aborted)
      update(job, { status: "error", error: whyNot(error), canRetry: true });
  } finally {
    running.delete(now);
    startNext();
  }
}

/** Starts what may start: a video doesn't take a place to wait for another one. */
function startNext() {
  while (running.size < AT_ONCE) {
    const isFilming = [...running].some(
      ({ job, isMaking }) => isMaking && isFilm(job.file),
    );
    const next = queue.findIndex(
      (job) => !isFilming || job.isUp || !isFilm(job.file),
    );
    if (next < 0) return;
    const [job] = queue.splice(next, 1);
    const now = { job, isMaking: !job.isUp };
    running.add(now);
    void run(now);
  }
}

/** Ends what is being done for a file. */
function stop(job: Job) {
  job.controller.abort();
  const waiting = queue.indexOf(job);
  if (waiting >= 0) queue.splice(waiting, 1);
  for (const now of running) if (now.job === job) running.delete(now);
}

/** Puts a file in the line again, before those that only wait. */
function restart(job: Job, next: Partial<Job>) {
  stop(job);
  const again = { ...job, ...next, controller: new AbortController() };
  jobs.set(job.key, again);
  update(again, {
    status: "waits",
    progress: 0,
    doing: undefined,
    left: undefined,
    error: undefined,
    help: undefined,
    canRetry: undefined,
    note: undefined,
    lowered: undefined,
    ...(again.isUp ? {} : { was: undefined, attached: undefined }),
  });
  queue.unshift(again);
  startNext();
}

/**
 * Takes files. Each promise says what was attached, once it is, or null when
 * the file was removed or found no room. One that fails stays, with its
 * reason, until someone tries it again or removes it.
 */
export function addUploads(
  files: File[],
  options: AddOptions,
): Promise<Attached | null>[] {
  const key = keyOfTray(options);
  const underWay = [...jobs.values()].filter(
    (job) => job.documentId === options.documentId && !(job.isUp && job.attach),
  ).length;
  const room = Math.max(0, MOST_FILES - (options.held ?? 0) - underWay);
  const taken = files.slice(0, room);
  const over = files.slice(room);
  const fresh: Upload[] = [];
  const promises = taken.map((file) => {
    let settle: Job["settle"] = () => undefined;
    const promise = new Promise<Attached | null>((resolve) => {
      settle = resolve;
    });
    const job: Job = {
      ...options,
      key: newId(),
      file,
      size: "small",
      controller: new AbortController(),
      settle,
    };
    jobs.set(job.key, job);
    const limit = limitOf(file);
    const isTooLarge = file.size > limit;
    const error =
      file.size === 0
        ? t("uploads.error.empty")
        : isTooLarge && !mayBeMedia(file)
          ? tooLarge(file, limit)
          : undefined;
    fresh.push({
      key: job.key,
      name: file.name || "file",
      size: file.size,
      type: file.type,
      previewUrl:
        !error && (isImage(file.type) || isVideo(file.type))
          ? URL.createObjectURL(file)
          : null,
      status: error ? "error" : "waits",
      progress: 0,
      error,
      originalTooLarge: isTooLarge,
    });
    if (!error) queue.push(job);
    return promise;
  });
  change(key, ({ uploads, leftOut = [] }) => ({
    uploads: [...uploads, ...fresh],
    leftOut: [...leftOut, ...over.map((file) => file.name)],
  }));
  startNext();
  return [...promises, ...over.map(() => Promise.resolve(null))];
}

/** Makes it anew in another size. */
export function chooseSize(key: string, size: Size) {
  const job = jobs.get(key);
  if (job) restart(job, { size, isAsIs: false, isUp: undefined });
}

/** Attaches it with its place: someone said so. */
export function attachAsIs(key: string) {
  const job = jobs.get(key);
  if (job) restart(job, { isAsIs: true, isUp: undefined });
}

/** Goes on where it failed: what is up isn't uploaded twice. */
export function tryAgain(key: string) {
  const job = jobs.get(key);
  if (job) restart(job, {});
}

export function removeUpload(key: string) {
  const job = jobs.get(key);
  // What is being attached can't be held back any more.
  if (!job || job.isAdding) return;
  stop(job);
  job.settle(null);
  drop(job, false);
  startNext();
}

export function dismissNotice(documentId: string, place?: string) {
  change(trayKey(documentId, place), () => ({ leftOut: undefined }));
}

/** Empties a document's list: its draft became an issue, or was discarded. */
export function clearUploads(documentId: string) {
  for (const job of jobs.values())
    if (job.documentId === documentId) removeUpload(job.key);
  dismissNotice(documentId);
}

/** Moves a field's files to the issue's own box, where the field is gone and they go on. */
export function moveToBox(documentId: string, place: string) {
  const from = trayKey(documentId, place);
  const tray = trays.get(from);
  if (!tray) return;
  for (const { key } of tray.uploads) {
    const job = jobs.get(key);
    if (job) job.place = undefined;
  }
  trays.delete(from);
  change(trayKey(documentId), ({ uploads, left, leftOut = [] }) => ({
    uploads: [
      ...uploads,
      ...tray.uploads.filter(({ status }) => status !== "done"),
    ],
    left: left + tray.left,
    leftOut: [...leftOut, ...(tray.leftOut ?? [])],
  }));
}

/** For tests, and to show every state of the box side by side. */
export function setTrayForTests(documentId: string, tray: Tray) {
  setTray(trayKey(documentId), tray);
}

export function resetUploads() {
  for (const job of jobs.values()) stop(job);
  jobs.clear();
  for (const key of trays.keys()) setTray(key, NONE);
}
