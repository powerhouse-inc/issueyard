// Sideways swipes on a phone, taken over from Power Chat: they open and close
// the sidebar from anywhere on the page, not only from the edge of the
// screen, which Android and iOS keep for their own "back". What uses a
// sideways finger itself comes first.
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type TouchEvent,
} from "react";

export type Side = "left" | "right";

/** A finger that rested this long first holds something: a menu, a text selection. */
const HOLD_MS = 450;
/** Movement up to here is a finger's tremble, in pixels. */
const SLOP = 10;
/**
 * Up to here a finger that goes sideways trembles. A phone's browser tells of
 * one from its eighth pixel on, and what we let pass then is its scroll until
 * the finger is lifted. That still glides when the swipe is done, and the next
 * tap only halts it: the sidebar needed two taps to go. So a step at a slant is
 * kept from it too, until it is sure; the browser can still scroll after that.
 */
const SIDE_SLOP = 6;
/** How far a finger goes sideways until it is a swipe, in pixels. */
const DISTANCE = 56;

/** Follows one finger, and says once when it has swiped. */
export function followFinger(options?: { untilRelease?: boolean }) {
  const untilRelease = options?.untilRelease ?? false;
  let from: { x: number; y: number; at: number } | null = null;
  let side: Side | null = null;
  let leans: Side | null = null;
  let dx = 0;
  return {
    start(x: number, y: number, at: number) {
      from = { x, y, at };
      side = null;
      leans = null;
      dx = 0;
    },
    move(x: number, y: number, at: number): Side | null {
      if (!from) return null;
      dx = x - from.x;
      if (!side) {
        const across = Math.abs(dx);
        const along = Math.abs(y - from.y);
        const goesSide = across > along * 1.5;
        leans = null;
        if (Math.max(across, along) <= (goesSide ? SIDE_SLOP : SLOP)) {
          if (across > SIDE_SLOP && across >= along)
            leans = dx > 0 ? "right" : "left";
          return null;
        }
        if (!goesSide || at - from.at >= HOLD_MS) {
          from = null;
          dx = 0;
          return null;
        }
        side = dx > 0 ? "right" : "left";
      }
      if (untilRelease) return null;
      if (Math.abs(dx) < DISTANCE) return null;
      from = null;
      return dx > 0 ? "right" : "left";
    },
    /** When `untilRelease`, says whether the finger lifted past the threshold. */
    release(): Side | null {
      const result =
        untilRelease && from && side && Math.abs(dx) >= DISTANCE
          ? dx > 0
            ? "right"
            : "left"
          : null;
      from = null;
      side = null;
      dx = 0;
      return result;
    },
    /** Horizontal distance from the start once the touch is a sideways swipe. */
    offset: () => (side ? dx : 0),
    /**
     * The side it went to, from its first step sideways until it is lifted:
     * for that long the touch is no scroll.
     */
    side: () => side,
    /** The side it may still turn out to go to, at a slant so far. */
    leans: () => leans,
    stop() {
      from = null;
      side = null;
      leans = null;
      dx = 0;
    },
  };
}

/** What uses a sideways finger itself. */
const OWN_TOUCH = [
  "input, textarea, select, audio, video[controls]",
  "[role=dialog], [role=alertdialog], [role=menu], [role=listbox], [role=slider]",
].join(", ");

/** What dnd-kit drags with a finger. */
const DRAGGABLE = "[aria-roledescription=draggable]:not([aria-disabled=true])";
/** Below this width the board's cards don't drag (06 "Drag and drop"). */
const CARDS_DRAG = "(min-width: 640px)";

/** Whether a finger moving `to` a side scrolls `element`. */
function scrolls(element: Element, to: Side): boolean {
  const { scrollLeft, scrollWidth, clientWidth } = element;
  const room =
    to === "right" ? scrollLeft : scrollWidth - clientWidth - scrollLeft;
  return room >= 1 && /auto|scroll/.test(getComputedStyle(element).overflowX);
}

/** Whether a finger put down on `target` may swipe `area` `to` a side. */
export function maySwipe(target: Element, area: Element, to: Side): boolean {
  // Zoomed in, a finger moves the page.
  if ((window.visualViewport?.scale ?? 1) > 1.01) return false;
  if (document.querySelector("[aria-modal=true]")) return false;
  const own = target.closest(OWN_TOUCH);
  if (own && own !== area && area.contains(own)) return false;
  if (target.closest(DRAGGABLE) && window.matchMedia(CARDS_DRAG).matches)
    return false;
  // Text that is being written moves its cursor; selected text its ends.
  const editor = target.closest("[contenteditable=true]");
  if (editor?.contains(document.activeElement)) return false;
  const selection = document.getSelection();
  if (
    selection?.rangeCount &&
    !selection.isCollapsed &&
    selection.getRangeAt(0).intersectsNode(target)
  )
    return false;
  for (
    let element: Element | null = target;
    element && element !== area;
    element = element.parentElement
  ) {
    // A bar on a timeline or a widget's handle, which a finger drags.
    if (getComputedStyle(element).touchAction === "none") return false;
    if (scrolls(element, to)) return false;
  }
  return true;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Props for an element that a swipe `to` a side does something for. */
export function useSwipe(
  enabled: boolean,
  to: Side,
  onSwipe: () => void,
  options?: { follow?: boolean },
) {
  const follow = options?.follow ?? false;
  const [finger] = useState(() => followFinger({ untilRelease: follow }));
  const may = useRef(false);
  const moved = useRef(false);
  const reduced = useRef(false);
  const act = useRef(onSwipe);
  useLayoutEffect(() => {
    act.current = onSwipe;
  });
  const snapBack = (area: HTMLElement) => {
    if (!moved.current) return;
    moved.current = false;
    area.style.transition = "transform 200ms ease-out";
    area.style.transform = "";
  };
  // React listens to touches in a way that can't keep the browser out of
  // them. It has to stay out of a sideways one: else it takes a quick swipe
  // for a scroll that still glides when the finger is gone, and the tap that
  // follows it, on what the swipe brought in, only for a halt.
  const bind = useCallback(
    (area: HTMLElement | null) => {
      if (!area) return;
      const onMove = (event: globalThis.TouchEvent) => {
        if (!may.current || event.touches.length !== 1) return;
        const [touch] = Array.from(event.touches);
        const swiped = finger.move(
          touch.clientX,
          touch.clientY,
          event.timeStamp,
        );
        if (finger.leans() === to && event.cancelable) event.preventDefault();
        if (finger.side() === to) {
          if (event.cancelable) event.preventDefault();
          if (follow && !reduced.current) {
            const shift =
              to === "right"
                ? Math.max(0, finger.offset())
                : Math.min(0, finger.offset());
            moved.current = true;
            area.style.transition = "none";
            area.style.transform = `translateX(${shift}px)`;
          }
        }
        if (swiped === to) act.current();
      };
      area.addEventListener("touchmove", onMove, { passive: false });
      return () => area.removeEventListener("touchmove", onMove);
    },
    [finger, follow, to],
  );
  return {
    "data-iy-swipe": "",
    ref: bind,
    onTouchStart: (event: TouchEvent<HTMLElement>) => {
      const area = event.currentTarget;
      finger.stop();
      snapBack(area);
      may.current = false;
      if (!enabled || event.touches.length !== 1) return;
      const target =
        event.target instanceof Element
          ? event.target
          : (event.target as Node | null)?.parentElement;
      // React also passes on the touches of menus and dialogs, which render
      // elsewhere in the page.
      if (!target || target.closest("[data-iy-swipe]") !== area) return;
      may.current = maySwipe(target, area, to);
      if (!may.current) return;
      reduced.current = prefersReducedMotion();
      const [touch] = Array.from(event.touches);
      finger.start(touch.clientX, touch.clientY, event.timeStamp);
    },
    onTouchEnd: (event: TouchEvent<HTMLElement>) => {
      const swiped = finger.release();
      may.current = false;
      if (swiped === to) {
        moved.current = false;
        act.current();
        return;
      }
      snapBack(event.currentTarget);
    },
    onTouchCancel: (event: TouchEvent<HTMLElement>) => {
      finger.stop();
      may.current = false;
      snapBack(event.currentTarget);
    },
  };
}
