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
 * Which opening of it stands there: from when it has come until it has gone,
 * else 0. What would hold up the slide waits for that: `inert` on what lies
 * behind has the browser go over the styles of all of it, and the entry in the
 * history for "back" has Connect draw its page anew.
 */
export function useStanding(open: boolean): number {
  const [now, setNow] = useState({ open, turn: 1, stands: false });
  if (now.open !== open)
    setNow({ ...now, open, turn: open ? now.turn + 1 : now.turn });
  useEffect(() => {
    const timer = setTimeout(
      () =>
        setNow((last) =>
          last.stands === open ? last : { ...last, stands: open },
        ),
      SLIDE_MS,
    );
    return () => clearTimeout(timer);
  }, [open]);
  return now.stands ? now.turn : 0;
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
