/**
 * The bytes of an attachment, asked of the Switchboard itself with the
 * reader's sign-in. Connect's client first asks for a signed address, and that
 * can fail for a file that the reader may have:
 * - a Switchboard without a signing secret has no such address (503);
 * - Connect asks with a pass of ten seconds, which is over before it arrives
 *   when the device's clock is slow (401). Ours is good for ten minutes.
 */
import { ambientRenownTokenProvider } from "@powerhousedao/reactor-browser";
import type { Load } from "./bytes.js";

/** Whether the server may still hand out the file, by what Connect's client threw. */
export function givesNoAddress(error: unknown): boolean {
  const { stage, status } = (error ?? {}) as {
    stage?: unknown;
    status?: unknown;
  };
  return stage === "download-target" && (status === 503 || status === 401);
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
