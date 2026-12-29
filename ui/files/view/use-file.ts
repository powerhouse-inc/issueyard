/** What components use to get at the bytes of an attachment (bytes.ts). */
import {
  useAttachments,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { typeToDraw } from "../file-kinds.js";
import {
  fileUrl,
  hasFile,
  holdFile,
  cachedStill,
  type Still,
} from "../files.js";
import { stillFor, stillKey } from "../stills.js";
import { switchboardOrigin } from "../../lib/use-index-api.js";
import { named, type ShownAttachment } from "./attachment.js";
import {
  bytesOnce,
  heldOf,
  loadAgain,
  onBytes,
  watchBytes,
  type Held,
  type Load,
} from "./bytes.js";
import { fromServer, signsNone } from "./from-server.js";

type Client = NonNullable<ReturnType<typeof useAttachments>>;
type Ref = `attachment://v${number}:${string}`;

/** `offline`: there is no connection to the files, and this one isn't here. */
export type Bytes = Held | { is: "idle" | "offline" };
const IDLE = { is: "idle" } as const;
const OFFLINE = { is: "offline" } as const;
const LOADING: Held = { is: "loading", tries: 0 };

/** The servers that sign no addresses, so that each is asked for one only once. */
const unsigned = new Set<string>();

const throughClient =
  (client: Client, documentId: string, ref: string): Load =>
  async (signal, onProgress) => {
    const { blob } = await client.downloadBlob(
      { documentId, ref: ref as Ref, signal },
      {
        onProgress: ({ stage, loaded, total }) =>
          onProgress(
            stage === "downloading" && total
              ? Math.min(100, Math.floor((100 * loaded) / total))
              : undefined,
          ),
      },
    );
    return blob;
  };

export const loadFrom =
  (
    client: Client,
    origin: string | undefined,
    documentId: string,
    ref: string,
  ): Load =>
  async (signal, onProgress) => {
    if (!origin || !unsigned.has(origin))
      try {
        return await throughClient(client, documentId, ref)(signal, onProgress);
      } catch (error) {
        if (!origin || !signsNone(error)) throw error;
        unsigned.add(origin);
      }
    return fromServer(origin, documentId, ref)(signal, onProgress);
  };

/** The bytes of `ref`; null loads nothing, as for what isn't in sight. */
export function useBytes(documentId: string, ref: string | null): Bytes {
  const client = useAttachments();
  const origin = switchboardOrigin(useDefaultDrivesUrl());
  const subscribe = useCallback(
    (tell: () => void) =>
      ref && client
        ? watchBytes(ref, loadFrom(client, origin, documentId, ref), tell)
        : () => undefined,
    [client, origin, documentId, ref],
  );
  const read = () => (ref ? heldOf(ref) : undefined);
  const held = useSyncExternalStore(subscribe, read, read);
  if (!ref) return IDLE;
  if (held?.is === "ready") return held;
  return client ? (held ?? LOADING) : OFFLINE;
}

/** Whether a file was given up, for a button that tries it again. */
export function useFailed(ref: string): boolean {
  const read = () => heldOf(ref)?.is === "failed";
  return useSyncExternalStore(onBytes, read, read);
}

/** All bytes of an attachment for a button, or why there are none. */
export function useBytesOnce(documentId: string) {
  const client = useAttachments();
  const origin = switchboardOrigin(useDefaultDrivesUrl());
  return useCallback(
    (ref: string): Promise<Blob> =>
      client
        ? bytesOnce(ref, loadFrom(client, origin, documentId, ref))
        : Promise.reject(new Error("No attachment client")),
    [client, origin, documentId],
  );
}

/**
 * The address under which the page draws a file. One of a drawing (SVG) is a
 * `data:` one: someone may open the picture in a tab of its own, and scripts
 * in it would then run as if they were the app's.
 */
export async function addressOf(
  blob: Blob,
  file: { fileName: string; mimeType: string },
): Promise<string> {
  const type = typeToDraw(file);
  const typed = blob.slice(0, blob.size, type);
  if (type !== "image/svg+xml") return URL.createObjectURL(typed);
  // A few lines of a drawing can stand for more than a tab can draw.
  const { readFile } = await import("../file-reader.js");
  const job = { file: blob, name: file.fileName, as: "drawing" } as const;
  await readFile(job, { first: true });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("Not readable"));
    reader.readAsDataURL(typed);
  });
}

export type Address = {
  url?: string;
  /** Without an address: how the load goes, or why the file can't be drawn. */
  bytes: Bytes;
  error?: string;
  again: () => void;
};

/**
 * The address of an attachment, loaded once it is `near` and good for as long
 * as this shows it. A file that was just attached has one from the start
 * (`seedFileUrl`).
 */
export function useAddress(
  documentId: string,
  attachment: ShownAttachment,
  near: boolean,
): Address {
  const { ref } = attachment;
  const { fileName, mimeType } = named(attachment);
  const isDrawing = typeToDraw({ fileName, mimeType }) === "image/svg+xml";
  // A drawing's address differs from the one of the same bytes as a file.
  const key = isDrawing ? `drawing:${ref}` : ref;
  const [got, setGot] = useState<{
    key: string;
    url?: string;
    error?: string;
  }>();
  const now = got?.key === key ? got : undefined;
  // What shows once stays, or the text around it would jump.
  const wants = near || now !== undefined;
  const bytes = useBytes(
    documentId,
    wants && !now && !hasFile(key) ? ref : null,
  );
  const blob = bytes.is === "ready" ? bytes.blob : undefined;
  useEffect(() => (wants ? holdFile(key) : undefined), [wants, key]);
  useEffect(() => {
    if (!wants || (!blob && !hasFile(key))) return;
    let live = true;
    const load = () =>
      blob ? Promise.resolve(blob) : Promise.reject(new Error("Gone"));
    fileUrl(key, load, (all) => addressOf(all, { fileName, mimeType })).then(
      (url) =>
        live &&
        setGot((was) =>
          was?.key === key && was.url === url ? was : { key, url },
        ),
      (error: Error) => live && setGot({ key, error: error.message }),
    );
    return () => {
      live = false;
    };
  }, [wants, key, blob, fileName, mimeType]);
  return {
    url: now?.url,
    error: now?.error,
    bytes,
    again: useCallback(() => {
      setGot(undefined);
      loadAgain(ref);
    }, [ref]),
  };
}

/** A video over this size isn't loaded for its still alone. */
const MOST_FOR_STILL = 20 * 1024 * 1024;

/** A picture out of a video with its length; null where there is none to show. */
export function useStill(
  documentId: string,
  attachment: ShownAttachment,
  near: boolean,
): { still?: Still | null; bytes: Bytes } {
  const { ref, sizeBytes = 0 } = attachment;
  const key = stillKey(ref);
  const [got, setGot] = useState<{ key: string; still: Still | null }>();
  const now = got?.key === key ? got.still : cachedStill(key);
  const small = sizeBytes <= MOST_FOR_STILL || heldOf(ref)?.is === "ready";
  const bytes = useBytes(
    documentId,
    near && small && now === undefined ? ref : null,
  );
  const blob = bytes.is === "ready" ? bytes.blob : undefined;
  useEffect(() => {
    if (!blob) return;
    const gone = new AbortController();
    stillFor(key, gone.signal, async (stop) => {
      const { videoFrame } = await import("../video-frame.js");
      return videoFrame(
        blob.size,
        (from, to) => Promise.resolve(blob.slice(from, to)),
        stop,
      );
    }).then(
      (still) => !gone.signal.aborted && setGot({ key, still }),
      () => !gone.signal.aborted && setGot({ key, still: null }),
    );
    return () => gone.abort();
  }, [blob, key]);
  return useMemo(
    () => ({ still: small ? now : (now ?? null), bytes }),
    [small, now, bytes],
  );
}
