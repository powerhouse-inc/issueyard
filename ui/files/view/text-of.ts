/** The text in an attachment that Issueyard renders itself: Markdown, pages, and the first lines on a card. */
import { useAttachments } from "@powerhousedao/reactor-browser";
import { useEffect, useState } from "react";
import { useBytes, type Bytes } from "./use-file.js";

/** Text by its byte order mark, UTF-8 without one: PowerShell's `>` writes UTF-16. */
export function decodeText(bytes: ArrayBuffer): string {
  const [first, second] = new Uint8Array(
    bytes,
    0,
    Math.min(2, bytes.byteLength),
  );
  const encoding =
    first === 0xff && second === 0xfe
      ? "utf-16le"
      : first === 0xfe && second === 0xff
        ? "utf-16be"
        : "utf-8";
  return new TextDecoder(encoding).decode(bytes);
}

/** Text holds no NUL, so a file that does is binary under a text name, such as a `.ts` video. */
export const isBinary = (text: string) => text.includes("\0");

/** What was read of a file, for as long as its bytes are kept: the next view has it at once. */
const texts = new WeakMap<Blob, string>();

export async function textOf(blob: Blob): Promise<string> {
  const known = texts.get(blob);
  if (known !== undefined) return known;
  const text = decodeText(await blob.arrayBuffer());
  texts.set(blob, text);
  return text;
}

/** The text of `ref` once it is `near`, up to `most` bytes. */
export function useText(
  documentId: string,
  ref: string,
  near: boolean,
  most: number,
): { text?: string; bytes: Bytes } {
  const online = useAttachments() !== undefined;
  const [got, setGot] = useState<{ ref: string; text: string }>();
  const now = got?.ref === ref ? got.text : undefined;
  const bytes = useBytes(
    documentId,
    near && (online || now === undefined) ? ref : null,
  );
  const blob = bytes.is === "ready" ? bytes.blob : undefined;
  // The declared size let the load start; the bytes decide what shows.
  const large = blob !== undefined && blob.size > most;
  useEffect(() => {
    if (!blob || large) return;
    let live = true;
    void textOf(blob).then((text) => live && setGot({ ref, text }));
    return () => {
      live = false;
    };
  }, [blob, large, ref]);
  const text = now ?? (blob && !large ? texts.get(blob) : undefined);
  return { text, bytes: large ? { is: "failed" } : bytes };
}
