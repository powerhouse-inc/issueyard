import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { followFinger, maySwipe } from "../../lib/swipe.js";

/** Swipes to the next file, 1, or the one before, -1, where the finger scrolls nothing itself. */
export function useSteps(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
  onStep: (by: 1 | -1) => void,
) {
  const act = useRef(onStep);
  useLayoutEffect(() => {
    act.current = onStep;
  });
  useEffect(() => {
    const { current: area } = ref;
    if (!area || !enabled) return;
    const gone = new AbortController();
    const finger = followFinger();
    let may = { left: false, right: false };
    // React's own listeners can't keep the browser out of a sideways finger.
    const ours = { signal: gone.signal, passive: false };
    area.addEventListener(
      "touchstart",
      (event) => {
        finger.stop();
        const { target } = event;
        if (event.touches.length !== 1 || !(target instanceof Element)) return;
        may = {
          left: maySwipe(target, area, "left"),
          right: maySwipe(target, area, "right"),
        };
        const [touch] = [...event.touches];
        finger.start(touch.clientX, touch.clientY, event.timeStamp);
      },
      { signal: gone.signal, passive: true },
    );
    area.addEventListener(
      "touchmove",
      (event) => {
        if (event.touches.length !== 1) return finger.stop();
        const [touch] = [...event.touches];
        const swiped = finger.move(
          touch.clientX,
          touch.clientY,
          event.timeStamp,
        );
        const side = swiped ?? finger.side();
        if (!side || !may[side]) return;
        if (event.cancelable) event.preventDefault();
        if (swiped) act.current(swiped === "left" ? 1 : -1);
      },
      ours,
    );
    area.addEventListener("touchend", () => finger.stop(), ours);
    area.addEventListener("touchcancel", () => finger.stop(), ours);
    return () => gone.abort();
  }, [ref, enabled]);
}
