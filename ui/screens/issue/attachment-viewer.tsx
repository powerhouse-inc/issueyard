import { useAttachments } from "@powerhousedao/reactor-browser";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  LoaderCircle,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { formatBytes } from "../../files/files.js";
import { heldOf } from "../../files/view/bytes.js";
import type { ShownAttachment } from "../../files/view/attachment.js";
import { useDownload } from "../../files/view/download.js";
import { kindLabel } from "../../files/view/kinds.js";
import type { Stage as StagePart, Taken } from "../../files/view/stage.js";
import { Tool } from "../../files/view/tool.js";
import { useBytesOnce } from "../../files/view/use-file.js";
import { useIsMobile } from "../../hooks/use-mobile.js";
import { useBack } from "../../lib/back.js";
import { t } from "../../strings/index.js";
import type { MarkdownContext } from "./markdown.js";

export type { ShownAttachment };

type StageView = typeof StagePart;
let loaded: StageView | undefined;

/** What draws the files, which loads with the first one that someone opens. */
function useStage() {
  const [state, setState] = useState<StageView | "loading" | "failed">(
    () => loaded ?? "loading",
  );
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (loaded) return;
    let live = true;
    import("../../files/view/stage.js").then(
      ({ Stage }) => {
        loaded = Stage;
        if (live) setState(() => Stage);
      },
      (error: unknown) => {
        console.warn("[issueyard] The viewer didn't load:", error);
        if (live) setState("failed");
      },
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  const again = () => {
    setState("loading");
    setAttempt((n) => n + 1);
  };
  return [state, again] as const;
}

/**
 * The attachment viewer (05 "Attachments"): it shows what is in a file, or
 * says that it can't. `items` are all attachments of the issue in order; the
 * arrows, the arrow keys and a swipe step through them. On a phone it fills
 * the screen, and "back" closes it.
 */
export function AttachmentViewer(props: {
  context: MarkdownContext;
  items: ShownAttachment[];
  index: number | null;
  onIndex: (index: number | null) => void;
}) {
  const { index, items, onIndex } = props;
  const shown = index === null ? undefined : items[index];
  const close = () => onIndex(null);
  useBack(shown !== undefined, close);
  if (index === null || !shown) return null;
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <Viewer {...props} index={index} shown={shown} onClose={close} />
    </Dialog>
  );
}

/** Whether the arrow keys scroll something sideways where the focus is. */
function scrollsSideways(target: Element, within: Element): boolean {
  for (
    let element: Element | null = target;
    element && element !== within;
    element = element.parentElement
  )
    if (
      element.scrollWidth > element.clientWidth + 1 &&
      /auto|scroll/.test(getComputedStyle(element).overflowX)
    )
      return true;
  return false;
}

/** What uses the keys itself. */
const OWN_KEYS = "input, textarea, select, audio, video, [role=tab]";

function Viewer(props: {
  context: MarkdownContext;
  items: ShownAttachment[];
  index: number;
  shown: ShownAttachment;
  onIndex: (index: number | null) => void;
  onClose: () => void;
}) {
  const { context, items, index, shown, onIndex, onClose } = props;
  const documentId = context.issueId;
  const phone = useIsMobile();
  const [Stage, again] = useStage();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [from, setFrom] = useState<1 | -1>();
  /** Files out of an archive, each on top of the one that it was in. */
  const [inside, setInside] = useState<{ ref: string; files: Taken[] }>();
  const files = inside?.ref === shown.ref ? inside.files : [];
  const top = files.at(-1)?.file ?? shown;
  const several = items.length > 1 && files.length === 0;
  const keys = useRef<((name: string) => boolean) | null>(null);
  const onKeys = useCallback((act: (name: string) => boolean) => {
    keys.current = act;
  }, []);
  const online = useAttachments() !== undefined;
  const once = useBytesOnce(documentId);
  const { download, question } = useDownload();

  const step = (by: 1 | -1) => {
    if (!several) return;
    setFrom(by);
    onIndex((index + by + items.length) % items.length);
  };
  const setFiles = (files: Taken[]) => setInside({ ref: shown.ref, files });
  const back = () => setFiles(files.slice(0, -1));
  const { ref } = shown;
  const onDownload = useCallback(
    (name: string, load?: () => Promise<Blob>) =>
      download(name, load ?? (() => once(ref))),
    [download, once, ref],
  );
  const onOpen = useCallback(
    (taken: Taken) =>
      setInside((was) => ({
        ref,
        files: [...(was?.ref === ref ? was.files : []), taken],
      })),
    [ref],
  );

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as Element;
    // React sends up the keys of a viewer that a Markdown file opened on top.
    if (!event.currentTarget.contains(target) || event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (target.closest(OWN_KEYS)) return;
    if (keys.current?.(event.key)) return event.preventDefault();
    const by = ({ ArrowLeft: -1, ArrowRight: 1 } as const)[event.key];
    if (!by || !several || scrollsSideways(target, event.currentTarget)) return;
    event.preventDefault();
    step(by);
  };

  const tools = (
    <>
      <span
        ref={setSlot}
        className="flex items-center gap-1 max-md:min-w-0 max-md:overflow-x-auto"
      />
      <Tool
        label={t("issue.attachment.download", { name: top.name })}
        disabled={
          !online && files.length === 0 && heldOf(shown.ref)?.is !== "ready"
        }
        onClick={() => onDownload(top.name, files.at(-1)?.load)}
      >
        <Download aria-hidden />
      </Tool>
    </>
  );
  const previous = several && (
    <Tool label={t("issue.attachment.previous")} onClick={() => step(-1)}>
      <ChevronLeft aria-hidden className="size-5" />
    </Tool>
  );
  const next = several && (
    <Tool label={t("issue.attachment.next")} onClick={() => step(1)}>
      <ChevronRight aria-hidden className="size-5" />
    </Tool>
  );
  return (
    <DialogContent
      showCloseButton={false}
      className="inset-0 flex h-dvh w-auto max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-0 p-0 sm:max-w-none md:inset-6 md:h-auto md:rounded-lg md:border"
      onKeyDown={onKeyDown}
      onOpenAutoFocus={(event) => {
        // The arrow keys then move what is in there.
        event.preventDefault();
        const dialog = event.currentTarget as HTMLElement;
        (dialog.querySelector<HTMLElement>("[data-stage]") ?? dialog).focus();
      }}
      onEscapeKeyDown={(event) => {
        const { target } = event;
        // It empties a search first, and then leads out of an archive.
        const typed = target instanceof HTMLInputElement && target.value !== "";
        if (!typed && files.length === 0) return;
        event.preventDefault();
        if (!typed) back();
      }}
    >
      <header className="iy-page-header flex shrink-0 items-center gap-1 border-b py-1 ps-4 pe-2 max-md:ps-3 max-md:pt-[max(4px,env(safe-area-inset-top))] max-md:pe-1">
        {files.length > 0 && (
          <Tool
            label={t("files.back", {
              name: files.at(-2)?.file.name ?? shown.name,
            })}
            className="-ms-2"
            onClick={back}
          >
            <ArrowLeft aria-hidden />
          </Tool>
        )}
        <div className="min-w-0 flex-1 py-1">
          <DialogTitle
            className="truncate text-sm leading-5 font-medium"
            title={top.name}
          >
            {top.name}
          </DialogTitle>
          <DialogDescription className="flex gap-2 truncate text-xs text-muted-foreground tabular-nums">
            <span>{kindLabel(top)}</span>
            {top.sizeBytes !== undefined && (
              <span>{formatBytes(top.sizeBytes)}</span>
            )}
            {several && (
              <span>
                {t("issue.attachment.position", {
                  index: index + 1,
                  count: items.length,
                })}
              </span>
            )}
            {files.length > 0 && (
              <span className="truncate">
                {t("files.inside", {
                  name: files.at(-2)?.file.name ?? shown.name,
                })}
              </span>
            )}
          </DialogDescription>
        </div>
        {!phone && tools}
        <Tool label={t("files.close")} onClick={onClose}>
          <X aria-hidden />
        </Tool>
      </header>
      <div className="flex min-h-0 flex-1 items-center">
        {!phone && several && <span className="shrink-0 px-2">{previous}</span>}
        <div className="relative h-full min-w-0 flex-1 overflow-hidden">
          {typeof Stage === "string" ? (
            <Waiting failed={Stage === "failed"} onAgain={again} />
          ) : (
            [undefined, ...files].map((taken, level) => (
              <Stage
                key={`${shown.ref} ${level}`}
                documentId={documentId}
                context={context}
                file={taken?.file ?? shown}
                taken={taken}
                from={level === 0 ? from : undefined}
                active={level === files.length}
                several={several}
                slot={slot}
                onKeys={onKeys}
                onStep={step}
                onClose={onClose}
                onOpen={onOpen}
                onBack={back}
                onDownload={onDownload}
              />
            ))
          )}
        </div>
        {!phone && several && <span className="shrink-0 px-2">{next}</span>}
      </div>
      {phone && (
        <footer className="flex shrink-0 items-center justify-center gap-1 border-t px-1 pt-1 pb-[max(4px,env(safe-area-inset-bottom))]">
          {previous}
          <span className="flex min-w-0 flex-1 items-center justify-center gap-1">
            {tools}
          </span>
          {next}
        </footer>
      )}
      {question}
    </DialogContent>
  );
}

function Waiting(props: { failed: boolean; onAgain: () => void }) {
  if (!props.failed)
    return (
      <p
        role="status"
        className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground"
      >
        <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />
        {t("issue.attachment.loading")}
      </p>
    );
  return (
    <div
      role="alert"
      className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center"
    >
      <div className="flex max-w-[420px] flex-col gap-1 text-sm">
        <p className="font-medium">{t("files.viewer.failed")}</p>
        <p className="text-muted-foreground">{t("files.viewer.failedBody")}</p>
      </div>
      <Button type="button" className="max-md:h-11" onClick={props.onAgain}>
        {t("files.again")}
      </Button>
    </div>
  );
}
