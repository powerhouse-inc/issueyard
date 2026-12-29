/**
 * A file's Markdown in a plain text field. The file may be up only minutes
 * after it was dropped, so its Markdown never lands where someone is writing
 * by then: it gets a line of its own after the paragraph the file was
 * dropped in, or at the end when that paragraph is gone.
 */
import { useEffect, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { t } from "../../strings/index.js";

/** Where `spot` in `before` is in `after`; null when the text around it was replaced. */
export function movedSpot(
  spot: number,
  before: string,
  after: string,
): number | null {
  const most = Math.min(before.length, after.length);
  let same = 0;
  while (same < most && before[same] === after[same]) same++;
  if (spot <= same) return spot;
  let end = 0;
  while (
    end < most - same &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  )
    end++;
  return spot >= before.length - end
    ? spot + after.length - before.length
    : null;
}

const FENCE = /^ {0,3}(```|~~~)/;

/**
 * `text` with `markdown` on lines of its own after the paragraph at `spot`,
 * or at the end. `end` is where it ends, and `caret` where a caret goes.
 */
export function placeInText(
  text: string,
  spot: number | null,
  markdown: string,
): { text: string; end: number; caret: (at: number) => number } {
  let at = text.length;
  // On an empty line it goes before the caret, which keeps its line.
  let isBefore = text === "" && spot !== null;
  if (spot !== null) {
    let isInCode = false;
    let line = 0;
    for (const words of text.split("\n")) {
      const lineEnd = line + words.length;
      if (FENCE.test(words)) isInCode = !isInCode;
      else if (!isInCode && words.trim() === "" && lineEnd >= spot) {
        isBefore = line <= spot;
        at = isBefore ? line : line - 1;
        break;
      }
      line = lineEnd + 1;
    }
  }
  const head = text.slice(0, at);
  const tail = text.slice(at);
  const breaks = (there: number) => "\n".repeat(Math.max(0, 2 - there));
  const above = head && breaks(/\n*$/.exec(head)![0].length);
  // The line that keeps the caret stays empty.
  const below = isBefore
    ? "\n\n"
    : tail.trim() && breaks(/^\n*/.exec(tail)![0].length);
  const start = at + above.length;
  const added = above.length + markdown.length + below.length;
  return {
    text: `${head}${above}${markdown}${below}${tail}`,
    end: start + markdown.length,
    caret: (old) => (old > at || (isBefore && old === at) ? old + added : old),
  };
}

type Spot = { at: number | null };

/**
 * Takes files into a text field: each goes to `onFiles`, and its Markdown
 * into the text once it is up. The caret stays where someone is writing.
 */
export function useLateFiles(options: {
  value: string;
  onText: (text: string) => void;
  onFiles: ((files: File[]) => Promise<string[]>) | undefined;
  maxLength: number;
}) {
  const latest = useRef(options);
  const spots = useRef(new Set<Spot>());
  const seen = useRef(options.value);
  const isHere = useRef(false);
  useLayoutEffect(() => {
    latest.current = options;
    const { value } = options;
    if (value === seen.current) return;
    for (const spot of spots.current)
      if (spot.at !== null) spot.at = movedSpot(spot.at, seen.current, value);
    seen.current = value;
  });
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  /** Puts `markdown` at `spot`; null when the field is gone or full. */
  const place = (
    markdown: string,
    spot: number | null,
    name: string,
    field?: HTMLTextAreaElement,
  ) => {
    if (!isHere.current) return null;
    const { onText, maxLength } = latest.current;
    const placed = placeInText(seen.current, spot, markdown);
    if (placed.text.length > maxLength) {
      toast.error(t("uploads.textFull", { name }));
      return null;
    }
    const { selectionStart = 0, selectionEnd = 0 } = field ?? {};
    flushSync(() => onText(placed.text));
    if (field?.isConnected && document.activeElement === field)
      field.setSelectionRange(
        placed.caret(selectionStart),
        placed.caret(selectionEnd),
      );
    return placed.end;
  };

  const take = (files: File[], field: HTMLTextAreaElement) => {
    const { onFiles, value } = latest.current;
    if (!onFiles) return;
    const at = Math.min(field.selectionStart, value.length);
    const mine = files.map((): Spot => ({ at }));
    for (const [index, file] of files.entries()) {
      spots.current.add(mine[index]);
      void onFiles([file]).then((markdown) => {
        const spot = mine[index];
        const end =
          markdown.length > 0
            ? place(markdown.join("\n\n"), spot.at, file.name, field)
            : null;
        spots.current.delete(spot);
        // The files keep their order, whichever is up first.
        if (end !== null)
          for (const later of mine.slice(index + 1)) later.at = end;
      });
    }
  };

  return {
    take,
    /** For Markdown whose own place is gone. */
    append: (markdown: string, name: string) =>
      void place(markdown, null, name),
  };
}
