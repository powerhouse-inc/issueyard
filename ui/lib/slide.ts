import { useEffect, useLayoutEffect, useState } from "react";

/** As long as the sidebar takes to come and go on a phone, here and in style.css. */
export const SLIDE_MS = 250;

/** A slow phone takes this long until a slide starts, so it ends later too. */
const FIRST_MS = 50;

/** Keeps what closes on the page until it has moved away. */
export function useSlide(open: boolean): "open" | "closed" | null {
  const [isAway, setAway] = useState(!open);
  if (open && isAway) setAway(false);
  useEffect(() => {
    if (open) return;
    const timer = setTimeout(() => setAway(true), SLIDE_MS + FIRST_MS);
    return () => clearTimeout(timer);
  }, [open]);
  if (open) return "open";
  return isAway ? null : "closed";
}

/**
 * What would hold up the slide, and so waits: it runs by itself once it has
 * begun.
 *
 * `behind`: what lies behind gets inert, which has the browser go over the
 * styles of all of it. From when the sidebar has come until it is on its way
 * out, so that a finger counts there again at once.
 *
 * `standing`: "back" gets its entry in the history, which has Connect draw its
 * page anew. From when the sidebar has come until it has gone, else 0; another
 * number each time it is opened, also when it was still on its way out.
 */
export function useStanding(open: boolean): {
  behind: boolean;
  standing: number;
} {
  const slide = useSlide(open);
  const [now, setNow] = useState({
    slide,
    turn: 1,
    stands: false,
    behind: false,
  });
  if (now.slide !== slide)
    setNow({
      slide,
      turn: slide === "open" ? now.turn + 1 : now.turn,
      stands: now.stands && slide !== null,
      behind: now.behind && slide !== null,
    });
  useEffect(() => {
    if (slide === null) return;
    const isOpen = slide === "open";
    const timer = setTimeout(
      () =>
        setNow((last) => ({
          ...last,
          stands: last.stands || isOpen,
          behind: isOpen,
        })),
      isOpen ? SLIDE_MS : FIRST_MS,
    );
    return () => clearTimeout(timer);
  }, [slide]);
  return { behind: now.behind, standing: now.stands ? now.turn : 0 };
}

/**
 * Keeps something empty behind <body>. After each step in the history Connect
 * puts something there for a moment, to read a colour. <body> would stop being
 * the last child then, and as Connect has a style for whatever stands in
 * something that isn't (its notices), the browser would go over the styles of
 * the whole page, twice.
 */
export function useBehindBody(): void {
  useLayoutEffect(() => {
    const last = document.createElement("template");
    document.documentElement.append(last);
    return () => last.remove();
  }, []);
}
