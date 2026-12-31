/**
 * What the viewer shows of one file, with the tools for it. It loads with the
 * first file that someone opens; the dialog around it is attachment-viewer.tsx.
 */
import {
  Code,
  Copy,
  LoaderCircle,
  RotateCcw,
  RotateCw,
  WrapText,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Button } from "../../components/ui/button.js";
import { useIsMobile } from "../../hooks/use-mobile.js";
import { useBack } from "../../lib/back.js";
import { cn } from "../../lib/utils.js";
import { OpenWindowButton } from "../../screens/issue/html-frame.js";
import type { MarkdownContext } from "../../screens/issue/markdown.js";
import { t } from "../../strings/index.js";
import { typeToShow } from "../file-kinds.js";
import { Hopeless, takeFile } from "../file-reader.js";
import { NOT_LOADED } from "../load-part.js";
import type { Entry } from "../readers/archive.js";
import { useZoom, type Limits } from "../use-zoom.js";
import {
  isMedia,
  isShown,
  kindOfAttachment,
  named,
  type ShownAttachment,
} from "./attachment.js";
import { fileOf } from "./archive.js";
import { heldOf, loadAgain } from "./bytes.js";
import { useContent, type Drawn } from "./content.js";
import { canCopyPicture, copyPicture, copyText } from "./copy.js";
import { Inside } from "./drawn.js";
import { Player } from "./media.js";
import {
  Picture,
  STEP,
  type PictureHandle,
  type PictureZoom,
} from "./picture.js";
import { Shield } from "./shield.js";
import { statusText } from "./status.js";
import { textOf } from "./text-of.js";
import { Tool } from "./tool.js";
import { addressOf, useBytes, type Bytes } from "./use-file.js";
import { usePlayable } from "./use-film.js";
import { useSteps } from "./use-steps.js";
import { whyNot } from "./why-not.js";

/** A file out of an archive, which nothing but the archive holds. */
export type Taken = { file: ShownAttachment; load: () => Promise<Blob> };

const FIXED: Limits = { least: 1, most: 1 };
const TEXT: Limits = { least: 0.5, most: 3 };
const PAGES: Limits = { least: 0.25, most: 5 };
const ZOOMS: Partial<Record<Drawn["is"], Limits>> = {
  ...{ markdown: TEXT, text: TEXT, word: TEXT, sheets: TEXT },
  ...{ slides: PAGES, pdf: PAGES },
};
/** Pages and pictures lie on something darker than the app. */
const ON_DARK = new Set<Drawn["is"]>(["pdf", "word", "slides", "picture"]);
/** They scroll in themselves, or not at all. */
const OWN_ROOM = new Set<Drawn["is"]>(["sheets", "page", "picture", "video"]);

/** The bytes of a file out of an archive, once there is one. */
function useTaken(taken: Taken | undefined) {
  const [got, setGot] = useState<{ blob?: Blob; error?: Error }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!taken) return;
    let live = true;
    taken.load().then(
      (blob) => live && setGot({ blob }),
      (error: Error) => live && setGot({ error }),
    );
    return () => {
      live = false;
    };
  }, [taken, attempt]);
  const bytes: Bytes = got?.blob
    ? { is: "ready", blob: got.blob }
    : { is: "loading", tries: 0 };
  return {
    bytes,
    error: got?.error,
    again: () => {
      setGot(undefined);
      setAttempt((n) => n + 1);
    },
  };
}

/** An address for bytes that no attachment stands for, or that aren't what its name says. */
function useBlobAddress(
  blob: Blob | undefined,
  { name, mimeType }: ShownAttachment,
  onFail: (why: string) => void,
) {
  const [got, setGot] = useState<{ blob: Blob; url: string }>();
  useEffect(() => {
    if (!blob) return;
    let live = true;
    const file = { fileName: name, mimeType };
    const address = addressOf(blob, file);
    address.then(
      (url) => live && setGot({ blob, url }),
      (error: Error) => live && onFail(whyNot(error)),
    );
    return () => {
      live = false;
      void address.then(URL.revokeObjectURL, () => undefined);
    };
  }, [blob, name, mimeType, onFail]);
  return got && got.blob === blob ? got.url : undefined;
}

export function Stage(props: {
  documentId: string;
  context: MarkdownContext;
  file: ShownAttachment;
  /** Where the file is out of an archive. */
  taken?: Taken;
  /** The side it comes in from: 1 after a step to the next file. */
  from?: 1 | -1;
  /** Nothing out of it lies on top. */
  active: boolean;
  /** There are other files to go to. */
  several: boolean;
  /** Where its tools go. */
  slot: HTMLElement | null;
  /** Tells what a key does here, and whether it does something. */
  onKeys: (act: (name: string) => boolean) => void;
  onStep: (by: 1 | -1) => void;
  onClose: () => void;
  onOpen: (taken: Taken) => void;
  onBack: () => void;
  onDownload: (name: string, load?: () => Promise<Blob>) => void;
}) {
  const { documentId, file, taken, active, onOpen, onDownload } = props;
  const { ref } = file;
  const phone = useIsMobile();
  const around = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const picture = useRef<PictureHandle>(null);
  const [source, setSource] = useState(false);
  const [wrap, setWrap] = useState<boolean>();
  const [turn, setTurn] = useState(0);
  const [near, setNear] = useState<PictureZoom>();

  const kind = kindOfAttachment(file);
  const can = isShown(file);
  // These draw from an address, which a file just attached has at once.
  const direct = can && !taken && !source && isMedia(kind);
  const address = usePlayable(documentId, file, direct);
  const held = useBytes(documentId, can && !taken && !direct ? ref : null);
  const own = useTaken(can ? taken : undefined);
  const bytes = taken ? own.bytes : direct ? address.bytes : held;
  const blob = bytes.is === "ready" ? bytes.blob : undefined;
  const content = useContent(
    file,
    direct ? undefined : blob,
    source,
    `${source}`,
  );
  const { onFail } = content;
  const drawn: Drawn | undefined =
    direct && address.url
      ? { is: kind as "picture" | "video" | "audio" }
      : content.drawn;
  const media = drawn && isMedia(drawn.is as typeof kind) ? drawn.is : null;
  const made = useBlobAddress(
    direct || !media ? undefined : blob,
    file,
    onFail,
  );
  const url = direct ? address.url : made;
  const error = own.error ?? asError(address.error) ?? content.error;
  const again = () => {
    content.again();
    if (taken) own.again();
    else if (direct) address.again();
    else loadAgain(ref);
  };
  // Whoever opens a file that was given up wants it tried again.
  useEffect(() => {
    if (!taken && heldOf(ref)?.is === "failed") loadAgain(ref);
  }, [taken, ref]);

  const zooms = (!error && drawn && ZOOMS[drawn.is]) || undefined;
  const { zoom, zoomTo, closer, further } = useZoom(area, zooms ?? FIXED);

  useBack(taken !== undefined, props.onBack);
  useSteps(
    around,
    props.several && active && media !== "picture",
    props.onStep,
  );

  const { onKeys } = props;
  useLayoutEffect(() => {
    if (!active) return;
    onKeys((name) => {
      if (media === "picture" && !error)
        return picture.current?.key(name) ?? false;
      const act =
        zooms &&
        {
          ...{ "+": closer, "=": closer, "-": further },
          "0": () => zoomTo(1),
        }[name];
      act?.();
      return act !== undefined;
    });
  });

  /** What someone used last here, before a file out of it lay on top. */
  const last = useRef<Element>(null);
  useEffect(() => {
    if (!active) return;
    const at = document.activeElement;
    const free = !at || at === document.body || at.matches("[role=dialog]");
    if (last.current?.isConnected) (last.current as HTMLElement).focus();
    else if (free || !at.isConnected)
      area.current?.focus({ preventScroll: true });
    last.current = null;
  }, [active]);
  // The arrow keys then move in the table, without a click into it.
  const is = drawn?.is;
  useEffect(() => {
    if (is !== "sheets" || document.activeElement !== area.current) return;
    area.current
      ?.querySelector<HTMLElement>("[data-scrolls]")
      ?.focus({ preventScroll: true });
  }, [is]);

  const takeFrom = useCallback(
    (entry: Entry): Taken => ({
      file: fileOf(entry),
      load: () =>
        blob
          ? takeFile({ file: blob, name: file.name, path: entry.path })
          : Promise.reject(new Error("Gone")),
    }),
    [blob, file.name],
  );
  const open = useCallback(
    (entry: Entry) => {
      last.current = document.activeElement;
      onOpen(takeFrom(entry));
    },
    [onOpen, takeFrom],
  );
  const download = useCallback(
    (entry: Entry) => {
      const { file, load } = takeFrom(entry);
      onDownload(file.name, load);
    },
    [onDownload, takeFrom],
  );
  const save = () => onDownload(file.name, taken?.load);

  const twoWays =
    source ||
    (kind === "picture" && typeToShow(named(file)) === "image/svg+xml") ||
    is === "markdown" ||
    is === "page" ||
    (is === "sheets" && kind === "table") ||
    (drawn?.is === "text" && drawn.spread);
  const wraps =
    drawn?.is === "text" && !error ? (wrap ?? drawn.prose) : undefined;
  const percent =
    media === "picture" ? (near?.percent ?? 100) : Math.round(zoom * 100);
  const tools = can && !error && (
    <>
      {twoWays && (
        <Tool
          label={t(source ? "files.meant" : "files.source")}
          on={source}
          onClick={() => setSource(!source)}
        >
          <Code aria-hidden />
        </Tool>
      )}
      {wraps !== undefined && (
        <Tool
          label={t("files.wrap")}
          on={wraps}
          onClick={() => setWrap(!wraps)}
        >
          <WrapText aria-hidden />
        </Tool>
      )}
      {media === "picture" && (
        <Tool
          label={t("files.rotate")}
          onClick={() => setTurn((turn + 90) % 360)}
        >
          <RotateCw aria-hidden />
        </Tool>
      )}
      {(zooms || media === "picture") && (
        <Zoom
          percent={percent}
          compact={phone}
          further={zooms ? zoom > zooms.least : !!near?.further}
          closer={zooms ? zoom < zooms.most : !!near?.closer}
          onFurther={() =>
            zooms ? further() : picture.current?.zoomBy(1 / STEP)
          }
          onCloser={() => (zooms ? closer() : picture.current?.zoomBy(STEP))}
          onReset={() => (zooms ? zoomTo(1) : picture.current?.whole())}
        />
      )}
      {blob && (twoWays || is === "text") && (
        <Tool
          label={t("files.copyText")}
          onClick={() => copyText(() => textOf(blob))}
        >
          <Copy aria-hidden />
        </Tool>
      )}
      {media === "picture" && url && !phone && canCopyPicture() && (
        <Tool
          label={t("files.copyPicture")}
          onClick={() => {
            const image = picture.current?.image();
            if (image) copyPicture(image);
          }}
        >
          <Copy aria-hidden />
        </Tool>
      )}
      {is === "page" && blob && (
        <OpenWindowButton
          name={file.name}
          load={() => Promise.resolve(blob)}
          className="size-9 max-md:size-11"
        />
      )}
    </>
  );

  const body = !can ? (
    <Sentence
      text={t(
        kind === null
          ? "files.onlyDownload"
          : kind === "old"
            ? "files.onlyDownloadOld"
            : "files.tooLarge",
      )}
      onDownload={save}
    />
  ) : bytes.is === "offline" && !url ? (
    <Sentence text={t("issue.attachment.unavailable")} />
  ) : error ? (
    error instanceof Hopeless ? (
      <Sentence text={error.message} onDownload={save} />
    ) : (
      <Sentence
        title={t("files.cant")}
        text={error.message === NOT_LOADED ? NOT_LOADED : undefined}
        onAgain={again}
        onDownload={save}
      />
    )
  ) : bytes.is === "failed" ? (
    <Sentence
      title={t("files.failed")}
      text={t("files.failedBody")}
      onAgain={again}
    />
  ) : !drawn || (media && !url) ? (
    <p
      role="status"
      className="flex h-full items-center justify-center gap-2 p-6 text-sm text-muted-foreground"
    >
      <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />
      {statusText(bytes)}
    </p>
  ) : media === "picture" ? (
    <Picture
      handle={picture}
      url={url!}
      name={file.name}
      isDrawing={url!.startsWith("data:image/svg")}
      turn={turn}
      several={props.several}
      onStep={props.onStep}
      onClose={props.onClose}
      onZoom={setNear}
      onFail={() => onFail(t("files.cantShowPicture"))}
    />
  ) : media ? (
    <div className="flex size-full items-center justify-center p-2 md:p-4">
      <Player
        url={url!}
        name={file.name}
        isSound={media === "audio"}
        way={address}
        onFail={() => onFail(t("files.cantPlayLong"))}
        className={
          media === "audio" ? "w-full max-w-[560px]" : "max-h-full max-w-full"
        }
      />
    </div>
  ) : (
    <Shield
      key={`${source}`}
      instead={<Sentence title={t("files.cant")} onDownload={save} />}
    >
      <Inside
        drawn={drawn as Parameters<typeof Inside>[0]["drawn"]}
        blob={blob}
        name={file.name}
        context={props.context}
        zoom={zoom}
        wrap={wrap}
        area={area}
        onFail={onFail}
        onOpen={open}
        onDownload={download}
      />
    </Shield>
  );
  const shows = !error && is !== undefined;
  const framed = shows && is === "page";
  return (
    <div
      ref={around}
      inert={!active}
      className={cn(
        "absolute inset-0",
        !active && "invisible",
        props.from &&
          "motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in-0",
        props.from === 1 && "motion-safe:slide-in-from-right-8",
        props.from === -1 && "motion-safe:slide-in-from-left-8",
      )}
    >
      <div
        ref={area}
        data-stage=""
        tabIndex={framed || (shows && is === "sheets") ? -1 : 0}
        {...(!framed && {
          role: "region",
          "aria-label": t("issue.attachment.frame", { name: file.name }),
        })}
        aria-busy={!shows && !error && bytes.is === "loading"}
        className={cn(
          "iy-file relative size-full overscroll-contain outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset",
          shows && OWN_ROOM.has(is) ? "overflow-hidden" : "overflow-auto",
          shows && ON_DARK.has(is) && "bg-muted",
        )}
      >
        {body}
      </div>
      {active && props.slot && createPortal(tools, props.slot)}
    </div>
  );
}

const asError = (why: string | undefined) =>
  why === undefined
    ? undefined
    : why === NOT_LOADED
      ? new Error(why)
      : new Hopeless(why);

function Zoom(props: {
  percent: number;
  compact: boolean;
  further: boolean;
  closer: boolean;
  onFurther: () => void;
  onCloser: () => void;
  onReset: () => void;
}) {
  const reset = t("files.zoomReset", { percent: props.percent });
  return (
    <>
      <Tool
        label={t("files.zoomOut")}
        disabled={!props.further}
        onClick={props.onFurther}
      >
        <ZoomOut aria-hidden />
      </Tool>
      {!props.compact && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={reset}
          title={reset}
          onClick={props.onReset}
          className="h-9 w-14 shrink-0 px-1 text-xs tabular-nums"
        >
          {props.percent}%
        </Button>
      )}
      <Tool
        label={t("files.zoomIn")}
        disabled={!props.closer}
        onClick={props.onCloser}
      >
        <ZoomIn aria-hidden />
      </Tool>
    </>
  );
}

/** Why there is nothing to see, and what one can do then. */
function Sentence(props: {
  title?: string;
  text?: ReactNode;
  onAgain?: () => void;
  onDownload?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center"
    >
      <div className="flex max-w-[420px] flex-col gap-1">
        {props.title && <p className="text-sm font-medium">{props.title}</p>}
        {props.text && (
          <p className="text-sm text-muted-foreground">{props.text}</p>
        )}
      </div>
      {(props.onAgain || props.onDownload) && (
        <div className="flex flex-wrap justify-center gap-2">
          {props.onAgain && (
            <Button
              type="button"
              className="max-md:h-11"
              onClick={props.onAgain}
            >
              <RotateCcw aria-hidden />
              {t("files.again")}
            </Button>
          )}
          {props.onDownload && (
            <Button
              type="button"
              variant={props.onAgain ? "outline" : "default"}
              className="max-md:h-11"
              onClick={props.onDownload}
            >
              {t("files.download")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
