/**
 * The bytes of an attachment, asked of the Switchboard itself with the
 * reader's sign-in. Connect's client first asks for a signed address, and a
 * Switchboard without a signing secret refuses every one of those, though it
 * hands the same file to whoever may read the document.
 */
import { ambientRenownTokenProvider } from "@powerhousedao/reactor-browser";
import type { Load } from "./bytes.js";

/** Whether the server signs no addresses, by what Connect's client threw. */
export function signsNone(error: unknown): boolean {
  const { stage, status } = (error ?? {}) as {
    stage?: unknown;
    status?: unknown;
  };
  return stage === "download-target" && status === 503;
}

export const fromServer =
  (origin: string, documentId: string, ref: string): Load =>
  async (signal, onProgress) => {
    const token = await ambientRenownTokenProvider();
    const hash = ref.slice(ref.lastIndexOf(":") + 1);
    const response = await fetch(
      `${origin}/attachments/${hash}?documentId=${encodeURIComponent(documentId)}`,
      { signal, headers: token ? { authorization: `Bearer ${token}` } : {} },
    );
    // 202 is a file that is still on its way to the server.
    if (response.status !== 200 || !response.body)
      throw new Error(`The file didn't come: ${response.status}`);
    const total = Number(response.headers.get("content-length"));
    const reader = response.body.getReader();
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      loaded += value.length;
      onProgress(
        total ? Math.min(100, Math.floor((100 * loaded) / total)) : undefined,
      );
    }
    return new Blob(parts, {
      type: response.headers.get("content-type") ?? "",
    });
  };
