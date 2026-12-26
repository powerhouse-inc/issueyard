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
/** How far a finger goes sideways until it is a swipe, in pixels. */
const DISTANCE = 56;

/** Follows one finger, and says once when it has swiped. */
export function followFinger() {
  let from: { x: number; y: number; at: number } | null = null;
  let side: Side | null = null;
  return {
    start(x: number, y: number, at: number) {
      from = { x, y, at };
      side = null;
    },
    move(x: number, y: number, at: number): Side | null {
      if (!from) return null;
      const dx = x - from.x;
      if (!side) {
        const across = Math.abs(dx);
        const along = Math.abs(y - from.y);
        if (Math.max(across, along) <= SLOP) return null;
        if (across <= along * 1.5 || at - from.at >= HOLD_MS) {
          from = null;
          return null;
        }
        side = dx > 0 ? "right" : "left";
      }
      if (Math.abs(dx) < DISTANCE) return null;
      from = null;
      return dx > 0 ? "right" : "left";
    },
    /**
     * The side it went to, from its first step sideways until it is lifted:
     * for that long the touch is no scroll.
     */
    side: () => side,
    stop() {
      from = null;
      side = null;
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

/** Props for an element that a swipe `to` a side does something for. */
export function useSwipe(enabled: boolean, to: Side, onSwipe: () => void) {
  const [finger] = useState(followFinger);
  const may = useRef(false);
  const act = useRef(onSwipe);
  useLayoutEffect(() => {
    act.current = onSwipe;
  });
  // React listens to touches in a way that can't keep the browser out of
  // them. It has to stay out of a sideways one: else it takes a quick swipe
  // for a scroll that still glides when the finger is gone, and the tap that
  // follows it, on what the swipe brought in, only for a halt.
  const follow = useCallback(
    (area: HTMLElement | null) => {
      if (!area) return;
      const onMove = (event: globalThis.TouchEvent) => {
        if (!may.current) return;
        const [touch] = Array.from(event.touches);
        const swiped = finger.move(
          touch.clientX,
          touch.clientY,
          event.timeStamp,
        );
        if (finger.side() === to && event.cancelable) event.preventDefault();
        if (swiped === to) act.current();
      };
      area.addEventListener("touchmove", onMove, { passive: false });
      return () => area.removeEventListener("touchmove", onMove);
    },
    [finger, to],
  );
  return {
    "data-iy-swipe": "",
    ref: follow,
    onTouchStart: (event: TouchEvent<HTMLElement>) => {
      finger.stop();
      may.current = false;
      if (!enabled || event.touches.length !== 1) return;
      const target = event.target as Element;
      const area = event.currentTarget;
      // React also passes on the touches of menus and dialogs, which render
      // elsewhere in the page.
      if (target.closest("[data-iy-swipe]") !== area) return;
      may.current = maySwipe(target, area, to);
      const [touch] = Array.from(event.touches);
      finger.start(touch.clientX, touch.clientY, event.timeStamp);
    },
    onTouchEnd: () => finger.stop(),
    onTouchCancel: () => finger.stop(),
  };
}
