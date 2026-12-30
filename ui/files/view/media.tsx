/** Videos and sounds: in the viewer, on a card and in a text. One plays at a time. */
import { LoaderCircle, Maximize2, Play, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import { playing, requestPlay, stopped } from "../playback.js";
import type { ShownAttachment } from "./attachment.js";
import { KindIcon } from "./kinds.js";
import { statusText } from "./status.js";
import { useStill } from "./use-file.js";
import { usePlayable, type Playable } from "./use-film.js";
import { useNearby } from "./use-nearby.js";

/** 75 seconds as "1:15". */
export function lengthText(seconds: number): string {
  const all = Math.round(seconds);
  const two = (value: number) => String(value).padStart(2, "0");
  const [hours, minutes] = [Math.floor(all / 3600), Math.floor(all / 60) % 60];
  return hours
    ? `${hours}:${two(minutes)}:${two(all % 60)}`
    : `${minutes}:${two(all % 60)}`;
}

/** The browser's own player, which pauses whatever played before. */
export function Player(props: {
  url: string;
  name: string;
  isSound: boolean;
  poster?: string;
  /** Whether it is still the one chosen last, as a load may take a while. */
  starts?: () => boolean;
  way: Pick<Playable, "retry" | "resume">;
  /** Nothing plays it; before that, it may have gone on another way. */
  onFail: () => void;
  onRetry?: (goesOn: boolean) => void;
  className?: string;
}) {
  const { way } = props;
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [plays] = useState(() => props.starts?.() ?? true);
  useEffect(() => {
    const player = ref.current;
    return () => {
      if (!player) return;
      player.pause();
      stopped(player);
    };
  }, []);
  const failed = async (player: HTMLMediaElement) => {
    // One that never began still waits to play, though it says it is paused.
    const goesOn = player.currentTime ? !player.paused : plays;
    if (!(await way.retry(player))) return props.onFail();
    player.autoplay = goesOn;
    props.onRetry?.(goesOn);
  };
  const Tag = props.isSound ? "audio" : "video";
  return (
    <Tag
      ref={ref}
      src={props.url}
      controls
      autoPlay={plays}
      aria-label={props.name}
      onPlay={(event) => playing(event.currentTarget)}
      onPause={(event) => stopped(event.currentTarget)}
      onLoadedMetadata={(event) => way.resume(event.currentTarget)}
      onError={(event) => void failed(event.currentTarget)}
      className={props.className}
      {...(!props.isSound && { playsInline: true, poster: props.poster })}
    />
  );
}

/** A play sign on a still, with how long the video is. */
export function PlaySign(props: { seconds?: number }) {
  return (
    <>
      <span className="absolute inset-0 m-auto flex size-10 items-center justify-center rounded-full bg-black/70 text-white shadow-sm ring-1 ring-white/30">
        <Play aria-hidden className="size-5 fill-current" />
      </span>
      {props.seconds !== undefined && (
        <span className="absolute end-1.5 bottom-1.5 rounded-sm bg-black/75 px-1 text-[11px] leading-[18px] font-medium text-white tabular-nums">
          {lengthText(props.seconds)}
        </span>
      )}
    </>
  );
}

/** What a press on "Play" loads, and how that goes. */
function usePlay(documentId: string, file: ShownAttachment) {
  const [starts, setStarts] = useState<() => boolean>();
  const [broken, setBroken] = useState(false);
  const way = usePlayable(documentId, file, starts !== undefined);
  const { url, bytes, error, again } = way;
  const failed = bytes.is === "failed" || !!error;
  return {
    ...{ url, starts, broken, failed, way },
    loads: starts !== undefined && !url && !failed && bytes.is !== "offline",
    note: broken
      ? t("files.cantPlay")
      : starts
        ? statusText(error ? { is: "failed" } : bytes)
        : undefined,
    onFail: () => setBroken(true),
    // Another player may take its place, and has a turn of its own then.
    onRetry: (goesOn: boolean) => {
      const turn = goesOn ? requestPlay() : () => false;
      setStarts(() => turn);
    },
    press: () => {
      if (failed) again();
      const turn = requestPlay();
      setStarts(() => turn);
    },
  };
}

/** A sound with a button that loads and plays it in its place. */
export function SoundPlayer(props: {
  documentId: string;
  file: ShownAttachment;
  className?: string;
}) {
  const { file } = props;
  const play = usePlay(props.documentId, file);
  if (play.url && !play.broken)
    return (
      <Player
        url={play.url}
        name={file.name}
        isSound
        starts={play.starts}
        way={play.way}
        onFail={play.onFail}
        onRetry={play.onRetry}
        className={cn("h-11 w-full", props.className)}
      />
    );
  return (
    <span className={cn("flex min-w-0 items-center gap-2", props.className)}>
      <Button
        type="button"
        size="icon"
        className="size-9 shrink-0 rounded-full max-md:size-11"
        disabled={play.loads || play.broken}
        aria-label={
          play.failed
            ? t("files.againFor", { name: file.name })
            : t("files.play", { name: file.name })
        }
        onClick={play.press}
      >
        {play.loads ? (
          <LoaderCircle aria-hidden className="motion-safe:animate-spin" />
        ) : play.failed ? (
          <RotateCw aria-hidden />
        ) : (
          <Play aria-hidden className="fill-current" />
        )}
      </Button>
      <span
        role="status"
        className="min-w-0 truncate text-[11px] text-muted-foreground"
      >
        {play.note}
      </span>
    </span>
  );
}

/** `![name](attachment://…)` of a sound: its name and the player. */
export function SoundEmbed(props: {
  documentId: string;
  file: ShownAttachment;
  onView: () => void;
}) {
  const { file } = props;
  return (
    <span
      role="figure"
      aria-label={file.name}
      data-sound-embed={file.name}
      className="my-2 flex w-full max-w-[420px] flex-col gap-2 rounded-md border bg-card p-2.5 text-card-foreground"
    >
      <button
        type="button"
        title={t("issue.attachment.view", { name: file.name })}
        onClick={props.onView}
        className="flex min-w-0 items-center gap-1.5 rounded-sm text-start text-xs font-medium outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 max-md:min-h-11"
      >
        <KindIcon file={file} className="size-4 shrink-0" />
        <span className="truncate">{file.name}</span>
      </button>
      <SoundPlayer documentId={props.documentId} file={file} />
    </span>
  );
}

/** `![name](attachment://…)` of a video: a still that plays in its place. */
export function VideoEmbed(props: {
  documentId: string;
  file: ShownAttachment;
  compact?: boolean;
  onView: () => void;
}) {
  const { documentId, file } = props;
  const [node, setNode] = useState<HTMLElement | null>(null);
  const near = useNearby(node);
  const { still } = useStill(documentId, file, near);
  const play = usePlay(documentId, file);
  const plays = play.url !== undefined && !play.broken;
  const height = props.compact ? "max-h-[320px]" : "max-h-[500px]";
  return (
    <span
      ref={setNode}
      role="figure"
      aria-label={file.name}
      data-video-embed={file.name}
      className={cn(
        "relative my-2 block w-full overflow-hidden rounded-md border bg-black align-top",
        props.compact ? "max-w-[420px]" : "max-w-[640px]",
      )}
    >
      {plays ? (
        <Player
          url={play.url!}
          name={file.name}
          isSound={false}
          poster={still?.url}
          starts={play.starts}
          way={play.way}
          onFail={play.onFail}
          onRetry={play.onRetry}
          className={cn("block w-full", height)}
        />
      ) : (
        <button
          type="button"
          disabled={play.loads || play.broken}
          aria-label={
            play.failed
              ? t("files.againFor", { name: file.name })
              : still
                ? t("files.playVideo", {
                    name: file.name,
                    length: lengthText(still.seconds),
                  })
                : t("files.play", { name: file.name })
          }
          onClick={play.press}
          className="relative block w-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
        >
          {still ? (
            <img
              src={still.url}
              alt=""
              draggable={false}
              className={cn("block w-full object-contain", height)}
            />
          ) : (
            <span className="block aspect-video w-full" />
          )}
          {play.note ? (
            <span
              role="status"
              className="absolute inset-0 flex items-center justify-center gap-2 bg-black/50 text-sm text-white"
            >
              {play.loads && (
                <LoaderCircle
                  aria-hidden
                  className="size-4 motion-safe:animate-spin"
                />
              )}
              {play.note}
              {play.failed && (
                <span className="flex items-center gap-1 underline">
                  <RotateCw aria-hidden className="size-4" />
                  {t("files.again")}
                </span>
              )}
            </span>
          ) : (
            <PlaySign seconds={still?.seconds} />
          )}
        </button>
      )}
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="absolute end-1 top-1 size-8 bg-black/60 text-white hover:bg-black/80 hover:text-white max-md:size-11"
        aria-label={t("issue.attachment.view", { name: file.name })}
        title={t("issue.attachment.viewFull")}
        onClick={props.onView}
      >
        <Maximize2 aria-hidden />
      </Button>
    </span>
  );
}
