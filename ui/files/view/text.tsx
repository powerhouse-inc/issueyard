/** Text and code: lines with numbers, or paragraphs that wrap. */
import { memo, type ReactNode, useMemo } from "react";
import type { Piece } from "../readers/highlight.js";
import type { TextFile } from "../readers/read.js";
import { longestLine, type Part, partsOf } from "../text-parts.js";

/** Lines that are laid out together, and only when they come on the screen. */
const PART = 80;

const drawPieces = (pieces: Piece[]): ReactNode[] =>
  pieces.map((piece, i) =>
    typeof piece === "string" ? (
      piece
    ) : (
      <span key={i} className={`iy-file-tone-${piece[0]}`}>
        {piece[1]}
      </span>
    ),
  );

const numbersOf = ({ from, lines }: Part): string =>
  Array.from({ length: lines }, (_, i) => from + i).join("\n");

const Lines = memo(function Lines({
  part,
  numbers,
}: {
  part: Part;
  numbers: boolean;
}) {
  return (
    <div
      className="iy-file-code-part"
      style={{ containIntrinsicHeight: `auto ${part.lines * 20}px` }}
    >
      {numbers && (
        <pre aria-hidden="true" className="iy-file-code-numbers">
          {numbersOf(part)}
        </pre>
      )}
      <pre className="iy-file-code-lines">
        <code>{drawPieces(part.pieces)}</code>
      </pre>
    </div>
  );
});

export function TextView({
  shown: { pieces, prose, lines },
  wrap = prose,
}: {
  shown: TextFile;
  /** Long lines go on below, instead of beyond the edge. */
  wrap?: boolean;
}) {
  const parts = useMemo(() => partsOf(pieces, PART), [pieces]);
  const longest = useMemo(() => longestLine(parts), [parts]);
  const digits = String(lines).length;
  return (
    <div
      className="iy-file-code"
      data-wrap={wrap || undefined}
      style={{
        ["--iy-digits" as string]: `${digits}ch`,
        ["--iy-longest" as string]: `${longest}ch`,
      }}
    >
      {parts.map((part) => (
        <Lines key={part.from} part={part} numbers={!wrap} />
      ))}
    </div>
  );
}
