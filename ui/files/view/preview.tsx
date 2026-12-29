/** What a file looks like, small: on its card, under the editor and in the `@` picker. */
import { FileCode } from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/utils.js";
import { HtmlThumbnail } from "../../screens/issue/html-frame.js";
import { t } from "../../strings/index.js";
import { formatBytes } from "../files.js";
import {
  isShown,
  kindOfAttachment,
  type ShownAttachment,
} from "./attachment.js";
import { KindIcon, KindTile } from "./kinds.js";
import { PlaySign } from "./media.js";
import { StatusTile } from "./status.js";
import { isBinary, useText } from "./text-of.js";
import { useAddress, useStill } from "./use-file.js";
import { useNearby } from "./use-nearby.js";

/** A text over this size isn't loaded for its first lines alone. */
const MOST_FOR_LINES = 2 * 1024 * 1024;
/** Enough letters to fill a card. */
const EXCERPT = 1000;

type Props = { documentId: string; file: ShownAttachment };

/**
 * Fills its place with the picture, a still of the video, the page or the
 * first lines, loaded once it is near the screen, and else with the kind.
 */
export function Preview(props: Props) {
  const { file } = props;
  if (!isShown(file)) return <KindTile file={file} />;
  switch (kindOfAttachment(file)) {
    case "picture":
      return <PicturePreview {...props} />;
    case "video":
      return <VideoPreview {...props} />;
    case "page":
      return (
        <>
          <HtmlThumbnail
            documentId={props.documentId}
            attachment={file}
            className="size-full"
          />
          <span className="absolute start-1.5 bottom-1.5 inline-flex h-[18px] items-center gap-1 rounded-full bg-background/90 px-1.5 text-[11px] font-medium text-foreground backdrop-blur-sm">
            <FileCode aria-hidden className="size-3" />
            {t("issue.attachment.html")}
          </span>
        </>
      );
    case "markdown":
    case "text":
    case "table":
      if ((file.sizeBytes ?? 0) <= MOST_FOR_LINES)
        return <TextPreview {...props} />;
  }
  return <KindTile file={file} />;
}

function PicturePreview({ documentId, file }: Props) {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const near = useNearby(node);
  const { url, bytes, error } = useAddress(documentId, file, near);
  // Some pictures, such as HEIC, only some browsers show.
  const [broken, setBroken] = useState<string>();
  return (
    <span ref={setNode} className="block size-full">
      {error || (url && broken === url) ? (
        <KindTile file={file} />
      ) : url ? (
        <img
          src={url}
          alt={file.name}
          draggable={false}
          onError={() => setBroken(url)}
          className="size-full object-cover"
        />
      ) : (
        <StatusTile bytes={bytes} />
      )}
    </span>
  );
}

function VideoPreview({ documentId, file }: Props) {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const near = useNearby(node);
  const { still, bytes } = useStill(documentId, file, near);
  return (
    <span ref={setNode} className="relative block size-full">
      {still ? (
        <>
          <img
            src={still.url}
            alt={file.name}
            draggable={false}
            className="size-full bg-black object-cover"
          />
          <PlaySign seconds={still.seconds} />
        </>
      ) : still === null ? (
        <KindTile file={file} note={formatBytes(file.sizeBytes ?? 0)} />
      ) : (
        <StatusTile bytes={bytes} />
      )}
    </span>
  );
}

function TextPreview({ documentId, file }: Props) {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const near = useNearby(node);
  const { text, bytes } = useText(documentId, file.ref, near, MOST_FOR_LINES);
  return (
    <span
      ref={setNode}
      inert
      data-text-thumbnail={file.name}
      className="block size-full overflow-hidden bg-background text-muted-foreground"
    >
      {text === undefined ? (
        <StatusTile bytes={bytes} />
      ) : text === "" || isBinary(text) ? (
        <KindTile file={file} />
      ) : (
        <span className="block p-1.5 text-start font-mono text-[8px] leading-[11px] whitespace-pre">
          {text.slice(0, EXCERPT)}
        </span>
      )}
    </span>
  );
}

/** A picture itself, tiny, or the icon of any other kind. */
export function AttachmentThumb(props: Props & { className?: string }) {
  const { file } = props;
  const [node, setNode] = useState<HTMLElement | null>(null);
  const near = useNearby(node);
  const isPicture = kindOfAttachment(file) === "picture";
  const { url } = useAddress(props.documentId, file, isPicture && near);
  if (url)
    return (
      <img
        src={url}
        alt={file.name}
        className={cn("rounded-sm object-cover", props.className)}
      />
    );
  return (
    <span
      ref={setNode}
      aria-hidden
      className={cn(
        "flex items-center justify-center rounded-sm bg-muted",
        props.className,
      )}
    >
      <KindIcon file={file} className="size-3.5" />
    </span>
  );
}
