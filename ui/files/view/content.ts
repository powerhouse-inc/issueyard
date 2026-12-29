/** What is in a file, ready to draw, or why it can't be shown. */
import { useCallback, useEffect, useState } from "react";
import { t } from "../../strings/index.js";
import type { FileKind } from "../file-kinds.js";
import { kindOf, typeToShow } from "../file-kinds.js";
import { Hopeless, readFile } from "../file-reader.js";
import { NOT_LOADED } from "../load-part.js";
import type { Shown } from "../readers/read.js";
import { named, type ShownAttachment } from "./attachment.js";
import { isBinary, textOf } from "./text-of.js";

/** Markdown over this size shows as it is written, which any size renders fast. */
const MARKDOWN_MAX = 512 * 1024;

/** What a reader made of it, or a file that needs none. */
export type Drawn =
  | Shown
  | { is: "markdown" | "page"; text: string }
  | { is: "pdf" | "picture" | "video" | "audio" };

export async function contentOf(
  attachment: ShownAttachment,
  file: Blob,
  source: boolean,
  signal: AbortSignal,
): Promise<Drawn> {
  if (file.size === 0) throw new Hopeless(t("files.empty"));
  const about = named(attachment);
  const name = about.fileName;
  const read = async (
    as: "source" | "text" | "table" | FileKind | null,
  ): Promise<Drawn> => {
    switch (as) {
      case "picture":
        // A few lines of a drawing can stand for more than a tab can draw.
        if (typeToShow(about) === "image/svg+xml")
          await readFile(
            { file, name, as: "drawing" },
            { signal, first: true },
          );
        return { is: as };
      case "pdf":
      case "video":
      case "audio":
        return { is: as };
      case "markdown":
        if (file.size > MARKDOWN_MAX) return read("source");
        return { is: as, text: await wordsOf(file) };
      case "page":
        return { is: as, text: await wordsOf(file) };
      case "old":
        throw new Hopeless(t("files.onlyDownloadOld"));
      case null:
        throw new Hopeless(t("files.onlyDownload"));
      default: {
        const shown = await readFile(
          { file, name, as },
          { signal, first: true },
        );
        return shown.is === "other" ? read(shown.kind) : shown;
      }
    }
  };
  return read(source ? "source" : kindOf(about));
}

async function wordsOf(file: Blob): Promise<string> {
  const text = await textOf(file);
  if (isBinary(text)) throw new Hopeless(t("issue.attachment.notText"));
  return text;
}

type Result = { of: string; drawn?: Drawn; error?: Error };

/**
 * Reads `blob` once it is there; `of` names the file and how it is shown.
 * Without one it still keeps why a picture or a video couldn't be drawn.
 */
export function useContent(
  attachment: ShownAttachment,
  blob: Blob | undefined,
  source: boolean,
  of: string,
) {
  const [result, setResult] = useState<Result>();
  const [attempt, setAttempt] = useState(0);
  const { name, mimeType } = attachment;
  useEffect(() => {
    if (!blob) return;
    const gone = new AbortController();
    const { signal } = gone;
    contentOf({ ref: "", name, mimeType }, blob, source, signal).then(
      (drawn) => !signal.aborted && setResult({ of, drawn }),
      (error: Error) => !signal.aborted && setResult({ of, error }),
    );
    return () => gone.abort();
  }, [blob, source, name, mimeType, of, attempt]);
  const now = result?.of === of ? result : undefined;
  return {
    drawn: now?.drawn,
    error: now?.error,
    /** Some files turn out to be broken only when they are drawn. */
    onFail: useCallback(
      (why: string) =>
        setResult({
          of,
          error: why === NOT_LOADED ? new Error(why) : new Hopeless(why),
        }),
      [of],
    ),
    again: () => {
      setResult(undefined);
      setAttempt((n) => n + 1);
    },
  };
}
