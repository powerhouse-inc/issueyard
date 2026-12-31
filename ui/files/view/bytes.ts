/**
 * The bytes of attachments, kept by content: a card, the viewer, a picture in
 * a text and a download share one load. A file that was attached a moment ago
 * may not be readable yet, so a load that fails is tried again after growing
 * pauses, for about two minutes, while something shows the file and the tab is
 * in sight. Then it says that it failed, until someone asks again.
 */
import { tell } from "../../lib/tell.js";

export type Held =
  /** `tries` counts the loads that failed so far. */
  | { is: "loading"; tries: number; percent?: number }
  | { is: "ready"; blob: Blob }
  | { is: "failed" };

export type Load = (
  signal: AbortSignal,
  /** Something came; without a number where nobody knows how much there is. */
  onProgress: (percent?: number) => void,
) => Promise<Blob>;

type Entry = {
  held: Held;
  /** What shows the file now. */
  tells: Set<() => void>;
  load?: Load;
  running?: AbortController;
  timer?: ReturnType<typeof setTimeout>;
  leaving?: ReturnType<typeof setTimeout>;
};

/** Two minutes in all. */
export const PAUSES_MS = [1, 2, 3, 5, 8, 13, 20, 30, 40].map((s) => s * 1000);
/** A load that brings nothing for so long is given up, and counts as some tries. */
const STILL_MS = 30_000;
const STILL_TRIES = 3;
/** The viewer takes over from a card without a gap, so a load outlives it for so long. */
const GRACE_MS = 1000;
/** Of what nothing shows, the latest are kept, up to so many bytes. */
const MOST_BYTES = 96 * 1024 * 1024;

const entries = new Map<string, Entry>();
const everybody = new Set<() => void>();
let listens = false;

const isHidden = () =>
  typeof document !== "undefined" && document.visibilityState === "hidden";

function put(entry: Entry, held: Held) {
  entry.held = held;
  for (const tell of [...entry.tells, ...everybody]) tell();
}

function stop(entry: Entry) {
  clearTimeout(entry.timer);
  entry.timer = undefined;
  entry.running?.abort();
  entry.running = undefined;
}

class StandsStill extends Error {}

/** Loads a file, and gives up once nothing comes any more. */
function start(
  load: Load,
  running: AbortController,
  onPercent: (percent: number) => void,
): Promise<Blob> {
  let timer: ReturnType<typeof setTimeout>;
  let again = () => undefined as void;
  const still = new Promise<never>((_, reject) => {
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        reject(new StandsStill());
        running.abort();
      }, STILL_MS);
    };
    wait();
    again = wait;
  });
  let last: number | undefined;
  const loads = (async () =>
    load(running.signal, (percent) => {
      again();
      if (percent === undefined || percent === last) return;
      last = percent;
      onPercent(percent);
    }))();
  return Promise.race([loads, still]).finally(() => clearTimeout(timer));
}

function run(entry: Entry) {
  const { load, held } = entry;
  if (!load || held.is !== "loading" || entry.running) return;
  if (entry.tells.size === 0 || isHidden()) return;
  clearTimeout(entry.timer);
  entry.timer = undefined;
  const running = new AbortController();
  entry.running = running;
  const { tries } = held;
  start(load, running, (percent) => {
    if (entry.running === running)
      put(entry, { is: "loading", tries, percent });
  }).then(
    (blob) => {
      if (entry.running !== running) return;
      entry.running = undefined;
      put(entry, { is: "ready", blob });
      tidy();
    },
    (error: unknown) => {
      if (entry.running !== running) return;
      entry.running = undefined;
      if (tries >= PAUSES_MS.length) {
        tell(error);
        return put(entry, { is: "failed" });
      }
      const by = error instanceof StandsStill ? STILL_TRIES : 1;
      put(entry, { is: "loading", tries: tries + by });
      if (!isHidden())
        entry.timer = setTimeout(() => run(entry), PAUSES_MS[tries]);
    },
  );
}

/** A tab that nobody sees asks for nothing; back in sight it asks at once. */
function listen() {
  if (listens || typeof document === "undefined") return;
  listens = true;
  document.addEventListener("visibilitychange", () => {
    for (const entry of entries.values()) {
      if (!isHidden()) run(entry);
      else {
        clearTimeout(entry.timer);
        entry.timer = undefined;
      }
    }
  });
}

/** Lets go of the oldest while there is too much, but of none on show. */
function tidy() {
  const sizeOf = ({ held }: Entry) =>
    held.is === "ready" ? held.blob.size : 0;
  let total = 0;
  for (const entry of entries.values()) total += sizeOf(entry);
  for (const [ref, entry] of entries) {
    if (total <= MOST_BYTES) return;
    if (entry.tells.size > 0 || entry.held.is !== "ready") continue;
    entries.delete(ref);
    total -= sizeOf(entry);
  }
}

function entryOf(ref: string): Entry {
  const entry: Entry = entries.get(ref) ?? {
    held: { is: "loading", tries: 0 },
    tells: new Set(),
  };
  // The one asked for last goes last.
  entries.delete(ref);
  entries.set(ref, entry);
  return entry;
}

/** What is known of a file now; undefined where nobody asked for it yet. */
export const heldOf = (ref: string): Held | undefined => entries.get(ref)?.held;

/** Loads a file, and tells of every change until the returned call. */
export function watchBytes(
  ref: string,
  load: Load,
  tell: () => void,
): () => void {
  listen();
  const entry = entryOf(ref);
  clearTimeout(entry.leaving);
  entry.load = load;
  entry.tells.add(tell);
  if (!entry.timer) run(entry);
  return () => {
    entry.tells.delete(tell);
    if (entry.tells.size > 0) return;
    if (entry.held.is === "ready") return tidy();
    entry.leaving = setTimeout(() => {
      if (entry.tells.size > 0) return;
      stop(entry);
      if (entries.get(ref) === entry) entries.delete(ref);
    }, GRACE_MS);
  };
}

/** Tells of every change of any file, without loading one. */
export function onBytes(tell: () => void): () => void {
  everybody.add(tell);
  return () => everybody.delete(tell);
}

/** Someone wants it now: it is asked for at once, and for two minutes again. */
export function loadAgain(ref: string) {
  const entry = entries.get(ref);
  if (!entry || entry.held.is === "ready" || entry.running) return;
  put(entry, { is: "loading", tries: 0 });
  run(entry);
}

/** A file that is here already, as one that was just attached: nothing loads it. */
export function seedBytes(ref: string, blob: Blob) {
  const entry = entryOf(ref);
  stop(entry);
  put(entry, { is: "ready", blob });
  tidy();
}

/** The bytes of a file once, for a download or a window of its own. */
export function bytesOnce(ref: string, load: Load): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const known = heldOf(ref);
    if (known?.is === "ready") return resolve(known.blob);
    // Whoever pressed a button waits for one answer, not for two minutes.
    start(load, new AbortController(), () => undefined).then((blob) => {
      seedBytes(ref, blob);
      resolve(blob);
    }, reject);
  });
}

/** Forgets all of them; for tests. */
export function forgetBytes() {
  for (const entry of entries.values()) {
    clearTimeout(entry.leaving);
    stop(entry);
  }
  entries.clear();
}
