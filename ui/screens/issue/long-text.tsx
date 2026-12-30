import { type ReactNode, useRef, useState } from "react";
import { Button } from "../../components/ui/button.js";
import { useSize } from "../../files/use-room.js";
import { t } from "../../strings/index.js";

const SHOWN = 400;
/** Folding away less than this isn't worth a click. */
const SPARE = 120;

/** The start of a text that is much longer than a screen has room for, and all of it on a click. */
export function LongText(props: { startsOpen?: boolean; children: ReactNode }) {
  const [chosen, setChosen] = useState<boolean>();
  const [content, { height }] = useSize();
  const top = useRef<HTMLDivElement>(null);
  const isLong = height > SHOWN + SPARE;
  const isOpen = chosen ?? props.startsOpen ?? false;
  const isFolded = isLong && !isOpen;
  return (
    <div ref={top} className="flex scroll-mt-16 flex-col items-start gap-1">
      <div
        className="w-full"
        style={
          isFolded
            ? {
                maxHeight: SHOWN,
                overflow: "hidden",
                maskImage:
                  "linear-gradient(to bottom, black calc(100% - 4rem), transparent)",
              }
            : undefined
        }
        // The browser's search and the Tab key go to what is folded away.
        onScroll={isFolded ? () => setChosen(true) : undefined}
      >
        <div ref={content}>{props.children}</div>
      </div>
      {isLong && (
        <Button
          variant="ghost"
          size="sm"
          className="-ms-2 h-7 px-2 text-xs max-md:h-11"
          aria-expanded={isOpen}
          onClick={() => {
            setChosen(!isOpen);
            // Without this the reader ends up far below the comment.
            if (isOpen)
              requestAnimationFrame(() =>
                top.current?.scrollIntoView({ block: "nearest" }),
              );
          }}
        >
          {isOpen ? t("issue.comment.showLess") : t("issue.comment.showAll")}
        </Button>
      )}
    </div>
  );
}
