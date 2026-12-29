/**
 * Files dragged over the window, dropped or pasted. Taken over from Power
 * Chat: for as long as files are over the window, the box shows where they
 * go. Let go beside it, a file would open in the browser and close the app;
 * that is kept from happening here.
 */
import {
  useEffect,
  useEffectEvent,
  useState,
  type DragEvent as ReactDragEvent,
} from "react";
import { ATTACHMENT_DRAG } from "../../lib/attachment-drag.js";

/** What takes files. Connect's own drop zone leaves such an element alone, too. */
const TAKES_FILES = "data-accepts-files";
/** Browsers say "over" again and again, the slowest every 350 ms. */
const GONE_AFTER_MS = 1200;
const EVENTS = ["dragenter", "dragover", "dragleave", "drop"] as const;

/** An attachment's card is dragged as Markdown, and is no file. */
export const hasFiles = (drag: {
  dataTransfer: Pick<DataTransfer, "types"> | null;
}): boolean => {
  const types = [...(drag.dataTransfer?.types ?? [])];
  return types.includes("Files") && !types.includes(ATTACHMENT_DRAG);
};

/** For the element that takes files wherever they are let go on it. */
export const takesFiles = (onFiles: ((files: File[]) => void) | undefined) => ({
  [TAKES_FILES]: "",
  onDragOver: (event: ReactDragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = onFiles ? "copy" : "none";
  },
  onDrop: (event: ReactDragEvent) => {
    if (event.defaultPrevented || !hasFiles(event)) return;
    event.preventDefault();
    onFiles?.([...event.dataTransfer.files]);
  },
});

/**
 * Whether something lies over `root`, so that nothing is for it: a window
 * hides what is behind it from screen readers, the issue panel doesn't.
 */
const isCovered = (root: Element) =>
  root.closest("[aria-hidden=true]") !== null ||
  (root.closest("[role=dialog]") === null &&
    document.querySelector("[role=dialog][aria-modal=false]") !== null);

/** Whether somebody drags files over the window right now, and `root` can take them. */
export function useFilesOver(root: Element | null): boolean {
  const [isOver, setIsOver] = useState(false);
  useEffect(() => {
    if (!root) return;
    let gone: ReturnType<typeof setTimeout> | undefined;
    const on = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      // Within the window, or out of it, or given up with Escape.
      if (event.type === "dragleave" && event.relatedTarget) return;
      const ends = event.type === "drop" || event.type === "dragleave";
      const target = event.target as Element | null;
      if (!target?.closest?.(`[${TAKES_FILES}]`) && !event.defaultPrevented) {
        event.preventDefault();
        if (!ends && event.dataTransfer) event.dataTransfer.dropEffect = "none";
      }
      if (event.type === "drop") return;
      clearTimeout(gone);
      setIsOver(!ends && !isCovered(root));
      // Some browsers never say that a drag ended outside.
      if (!ends) gone = setTimeout(() => setIsOver(false), GONE_AFTER_MS);
    };
    // A text field that takes a drop keeps it from bubbling, so the end of
    // the drag is heard on the way down. What is dropped on must still be
    // there when the drop arrives.
    const end = () => {
      clearTimeout(gone);
      gone = setTimeout(() => setIsOver(false));
    };
    for (const name of EVENTS) window.addEventListener(name, on);
    window.addEventListener("drop", end, true);
    return () => {
      clearTimeout(gone);
      for (const name of EVENTS) window.removeEventListener(name, on);
      window.removeEventListener("drop", end, true);
    };
  }, [root]);
  return isOver;
}

const isTextField = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest("input, textarea, [contenteditable=true]") !== null;

/**
 * Files pasted anywhere on `root`, also while nothing has the focus. A text
 * field that takes files itself has done so already, and one that doesn't
 * keeps a paste that brings text along, as from a spreadsheet.
 */
export function usePastedFiles(
  root: Element | null,
  onFiles: ((files: File[]) => void) | undefined,
) {
  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    const files = [...(event.clipboardData?.files ?? [])];
    if (!root || !onFiles || event.defaultPrevented || files.length === 0)
      return;
    const target = event.target as Node | null;
    const isInside = root.contains(target);
    if (!isInside && (isTextField(target) || isCovered(root))) return;
    if (isTextField(target) && event.clipboardData?.getData("text/plain"))
      return;
    event.preventDefault();
    onFiles(files);
  });
  useEffect(() => {
    const listener = (event: ClipboardEvent) => onPaste(event);
    document.addEventListener("paste", listener);
    return () => document.removeEventListener("paste", listener);
  }, []);
}

/** Whether `node` is on the screen. Without IntersectionObserver (tests) it is. */
export function useIsOnScreen(node: Element | null): boolean {
  const [isOnScreen, setIsOnScreen] = useState(true);
  useEffect(() => {
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) =>
      setIsOnScreen(entries.at(-1)?.isIntersecting ?? true),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return isOnScreen;
}
