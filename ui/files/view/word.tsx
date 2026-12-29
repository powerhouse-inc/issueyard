/**
 * A Word file as white sheets, carried over from Powerhouse's grant
 * management. What it draws comes from readers/docx.ts, which lets only
 * colours, sizes and links through. On a phone the text flows anew.
 */
import {
  type CSSProperties,
  createContext,
  memo,
  useContext,
  useMemo,
} from "react";
import type {
  DocxBlock,
  DocxBorder,
  DocxCell,
  DocxInline,
  DocxLayout,
  DocxParagraph,
  DocxRunStyle,
  DocxTable,
} from "../readers/docx.js";
import { usePortions } from "../use-portions.js";
import { useUrls } from "../use-urls.js";
import { t } from "../../strings/index.js";
import { FileLink } from "./link.js";

const INK = "#3f3f3f";
const HEADINGS = [1.6, 1.45, 1.3, 1.2, 1.12, 1.06];
const SMALLER = 0.75;

type Shared = { baseSizePt: number; pictures: Record<string, string> };
const Sheets = createContext<Shared>({ baseSizePt: 11, pictures: {} });

const round = (value: number) => Math.round(value * 100) / 100;

function runStyle(style: DocxRunStyle, baseSizePt: number): CSSProperties {
  const lines = [
    style.underline && "underline",
    style.strike && "line-through",
  ].filter(Boolean);
  const raised = style.position !== "baseline";
  const size = raised
    ? round((style.sizePt ?? baseSizePt) * SMALLER)
    : style.sizePt;
  return {
    fontWeight: style.bold ? "bold" : undefined,
    fontStyle: style.italic ? "italic" : undefined,
    textDecoration: lines.join(" ") || undefined,
    verticalAlign: raised ? style.position : undefined,
    fontSize: size === null ? undefined : `${size}pt`,
    color: style.color === null ? undefined : `#${style.color}`,
    backgroundColor:
      style.background === null ? undefined : `#${style.background}`,
    textTransform: style.caps === "all" ? "uppercase" : undefined,
    fontVariant: style.caps === "small" ? "small-caps" : undefined,
    opacity: style.prompt ? 0.55 : undefined,
  };
}

const line = (border: DocxBorder) =>
  border === "none" ? "none" : `${border === "thin" ? 1 : 2}px solid ${INK}`;

const cellStyle = (cell: DocxCell): CSSProperties => ({
  borderTop: line(cell.borders.top),
  borderRight: line(cell.borders.right),
  borderBottom: line(cell.borders.bottom),
  borderLeft: line(cell.borders.left),
  backgroundColor: cell.background ? `#${cell.background}` : undefined,
  verticalAlign: cell.verticalAlign,
});

function paragraphStyle(
  paragraph: DocxParagraph,
  baseSizePt: number,
): CSSProperties {
  const { heading } = paragraph;
  const scale = HEADINGS[Math.min(Math.max(heading ?? 1, 1), 6) - 1];
  const { align, rtl } = paragraph;
  return {
    // "Left" is where a line begins, which is on the right in Arabic.
    textAlign:
      rtl && align === "left"
        ? "right"
        : rtl && align === "right"
          ? "left"
          : align,
    marginTop: `${paragraph.spaceBeforePt}pt`,
    marginBottom: `${paragraph.spaceAfterPt}pt`,
    marginInlineStart: `${paragraph.indentPt}pt`,
    textIndent: `${paragraph.firstLinePt}pt`,
    backgroundColor:
      paragraph.background === null ? undefined : `#${paragraph.background}`,
    ...(heading !== null && {
      fontWeight: "bold",
      fontSize: `${round(baseSizePt * scale)}pt`,
    }),
  };
}

export const WordView = memo(function WordView({
  shown,
}: {
  shown: DocxLayout;
}) {
  const { baseSizePt, font, page, pages, header, footer, notes } = shown;
  const pictures = useUrls(shown.pictures);
  const width = page.widthPt > 0 ? page.widthPt : 1;
  const share = (points: number) => `${round((points / width) * 100)}%`;
  const text: CSSProperties = {
    fontFamily: font ? `"${font}", sans-serif` : "sans-serif",
    fontSize: `${baseSizePt}pt`,
  };
  const sheet: CSSProperties = {
    ...text,
    paddingTop: share(page.marginTopPt),
    paddingRight: share(page.marginRightPt),
    paddingBottom: share(page.marginBottomPt),
    paddingLeft: share(page.marginLeftPt),
    aspectRatio: `${width} / ${page.heightPt}`,
  };
  const maxWidth = `${round((width * 4) / 3)}px`;
  /** How many blocks there are before each page. */
  const before: number[] = [];
  let total = 0;
  for (const { blocks } of pages) {
    before.push(total);
    total += blocks.length;
  }
  const drawn = usePortions(total, 120);
  const shared = useMemo(
    () => ({ baseSizePt, pictures }),
    [baseSizePt, pictures],
  );
  return (
    <Sheets.Provider value={shared}>
      <div className="iy-file-word">
        {pages.map(
          ({ blocks }, i) =>
            (before[i] < drawn || drawn === total) && (
              <section
                key={i}
                aria-label={t("files.page", { page: i + 1 })}
                className="iy-file-word-sheet"
                style={{ ...sheet, maxWidth }}
              >
                {header.length > 0 && (
                  <div className="iy-file-word-header">
                    <Blocks blocks={header} />
                  </div>
                )}
                <div className="min-w-0 flex-auto">
                  <Blocks blocks={blocks.slice(0, drawn - before[i])} />
                </div>
                {footer.length > 0 && (
                  <div className="iy-file-word-footer">
                    <Blocks blocks={footer} />
                  </div>
                )}
              </section>
            ),
        )}
        {notes.length > 0 && drawn === total && (
          <section
            aria-label={t("files.notes")}
            className="iy-file-word-sheet iy-file-word-notes"
            style={{ ...text, maxWidth }}
          >
            {notes.map(({ label, blocks }, i) => (
              <div key={i}>
                <sup>{label}</sup>
                <div className="min-w-0">
                  <Blocks blocks={blocks} />
                </div>
              </div>
            ))}
          </section>
        )}
      </div>
    </Sheets.Provider>
  );
});

const Blocks = ({ blocks }: { blocks: DocxBlock[] }) =>
  blocks.map((block, i) =>
    block.kind === "TABLE" ? (
      <Table key={i} table={block} />
    ) : (
      <Paragraph key={i} paragraph={block} />
    ),
  );

const Paragraph = memo(function Paragraph({
  paragraph,
}: {
  paragraph: DocxParagraph;
}) {
  const { baseSizePt } = useContext(Sheets);
  const { heading, label, firstLinePt, inlines, boxes } = paragraph;
  // The number of a list hangs in the room that the first line leaves.
  const labelStyle: CSSProperties =
    firstLinePt < 0
      ? {
          display: "inline-block",
          minWidth: `${-firstLinePt}pt`,
          textIndent: 0,
        }
      : { display: "inline-block", marginRight: "0.4em", textIndent: 0 };
  return (
    <>
      <p
        {...(heading !== null && {
          role: "heading",
          "aria-level": Math.min(heading + 2, 6),
        })}
        dir={paragraph.rtl ? "rtl" : undefined}
        style={paragraphStyle(paragraph, baseSizePt)}
      >
        {label !== null && (
          <span className="whitespace-pre" style={labelStyle}>
            {label}
          </span>
        )}
        {inlines.map((inline, i) => (
          <Inline key={i} inline={inline} />
        ))}
      </p>
      {boxes.map((box, i) => (
        <div key={i} className="iy-file-word-box">
          <Blocks blocks={box} />
        </div>
      ))}
    </>
  );
});

const Table = memo(({ table }: { table: DocxTable }) => (
  <div className="max-w-full overflow-x-auto">
    <table>
      <colgroup>
        {table.columns.map((column, i) => (
          <col key={i} style={{ width: `${column}%` }} />
        ))}
      </colgroup>
      <tbody>
        {table.rows.map((row, r) => (
          <tr key={r}>
            {row.map((cell, c) => (
              <td
                key={c}
                colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
                rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
                style={cellStyle(cell)}
              >
                <Blocks blocks={cell.blocks} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
));

function Inline({ inline }: { inline: DocxInline }) {
  const { baseSizePt, pictures } = useContext(Sheets);
  switch (inline.kind) {
    case "TEXT": {
      const text = (
        <span style={runStyle(inline.style, baseSizePt)}>{inline.text}</span>
      );
      return inline.href === null ? (
        text
      ) : (
        <FileLink to={inline.href}>{text}</FileLink>
      );
    }
    case "BREAK":
      return <br />;
    case "TAB":
      return <span aria-hidden="true" className="inline-block w-[2em]" />;
    case "PICTURE": {
      const { widthPx, heightPx } = inline;
      const alt = inline.alt || t("files.kind.picture");
      const url = pictures[inline.picture];
      if (inline.picture === "")
        return (
          <span
            className="iy-file-word-missing"
            style={{
              width: widthPx ?? undefined,
              height: heightPx ?? undefined,
            }}
          >
            {alt}
          </span>
        );
      return (
        <img
          src={url}
          alt={alt}
          width={widthPx ?? undefined}
          height={heightPx ?? undefined}
          loading="lazy"
          style={{ width: widthPx ?? undefined }}
        />
      );
    }
    case "NOTE":
      return <sup>{inline.label}</sup>;
  }
}
