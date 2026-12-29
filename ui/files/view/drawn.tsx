/** Draws what is in a file, whichever kind it is, but for pictures, videos and sounds. */
import { memo, type RefObject } from "react";
import { HtmlFrame } from "../../screens/issue/html-frame.js";
import type { MarkdownContext } from "../../screens/issue/markdown.js";
import { t } from "../../strings/index.js";
import type { Entry } from "../readers/archive.js";
import { ArchiveView } from "./archive.js";
import type { Drawn } from "./content.js";
import { MarkdownFile } from "./markdown-file.js";
import { PdfView } from "./pdf.js";
import { SlidesView } from "./slides.js";
import { SheetsView } from "./table.js";
import { TextView } from "./text.js";
import { WordView } from "./word.js";

const GoesOn = () => (
  <p className="px-4 py-6 text-center text-sm text-muted-foreground">
    {t("files.goesOn")}
  </p>
);

export const Inside = memo(function Inside(props: {
  drawn: Exclude<Drawn, { is: "picture" | "video" | "audio" }>;
  blob: Blob | undefined;
  name: string;
  context: MarkdownContext;
  zoom: number;
  wrap: boolean | undefined;
  area: RefObject<HTMLElement | null>;
  onFail: (why: string) => void;
  onOpen: (entry: Entry) => void;
  onDownload: (entry: Entry) => void;
}) {
  const { drawn, zoom, area } = props;
  switch (drawn.is) {
    case "markdown":
      return (
        <div style={{ zoom }}>
          <MarkdownFile text={drawn.text} context={props.context} />
        </div>
      );
    case "page":
      return (
        <HtmlFrame html={drawn.text} name={props.name} className="size-full" />
      );
    case "text":
      return (
        <div style={{ zoom }}>
          <TextView shown={drawn} wrap={props.wrap} />
          {drawn.cut && <GoesOn />}
        </div>
      );
    case "sheets":
      return <SheetsView shown={drawn} size={zoom} />;
    case "word":
      return (
        <div style={{ zoom }}>
          <WordView shown={drawn} />
          {drawn.cut && <GoesOn />}
        </div>
      );
    case "slides":
      return (
        <>
          <SlidesView shown={drawn} zoom={zoom} area={area} />
          {drawn.cut && <GoesOn />}
        </>
      );
    case "archive":
      return (
        <ArchiveView
          shown={drawn}
          onOpen={props.onOpen}
          onDownload={props.onDownload}
        />
      );
    case "pdf":
      return props.blob ? (
        <PdfView
          bytes={props.blob}
          zoom={zoom}
          area={area}
          onFail={props.onFail}
        />
      ) : null;
  }
});
