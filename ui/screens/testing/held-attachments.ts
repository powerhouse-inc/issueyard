// An attachment service whose uploads end when the test says so.
import type { AttachmentService } from "../issue/attach.js";

export function heldAttachments() {
  const log: string[] = [];
  const held = new Map<
    string,
    { ends: (error?: Error) => void; is: (percent: number) => void }
  >();
  const service: AttachmentService = {
    available: true,
    prepare: (file, documentId) =>
      Promise.resolve({
        ref: `attachment://v1:${file.name}`,
        sizeBytes: file.size,
        mimeType: file.type,
        name: file.name,
        upload: (onProgress, signal) => {
          log.push(`up ${file.name} to ${documentId}`);
          return new Promise<void>((resolve, reject) => {
            const ends = (error?: Error) => {
              held.delete(file.name);
              if (error) reject(error);
              else resolve();
            };
            signal?.addEventListener("abort", () => ends(new Error("aborted")));
            held.set(file.name, { ends, is: onProgress });
          });
        },
      }),
  };
  const of = (name: string) => {
    const upload = held.get(name);
    if (!upload) throw new Error(`${name} isn't going up`);
    return upload;
  };
  return {
    service,
    /** "up <name> to <document>", one for each upload that began. */
    log,
    names: () => [...held.keys()],
    progress: (name: string, percent: number) => of(name).is(percent),
    finish: (name: string) => of(name).ends(),
    fail: (name: string) => of(name).ends(new Error("no connection")),
  };
}
