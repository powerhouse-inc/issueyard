import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useSlide } from "../lib/slide.js";
import { useSwipe } from "../lib/swipe.js";
import { cn } from "../lib/utils.js";

/**
 * How much of the app Connect's bar of apps covers while the sidebar is open.
 * It lies over a page that has the whole screen, and under any other.
 */
function useBarOver(open: boolean): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const bar =
      open &&
      document.querySelector<HTMLElement>("[data-connect-sidebar][data-phone]");
    if (!bar) return;
    const measure = () =>
      setHeight(
        getComputedStyle(bar).position === "fixed" ? bar.offsetHeight : 0,
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [open]);
  return height;
}

/**
 * The sidebar below 768 px (12 §7): it slides in over the page, and out with
 * a swipe back, a tap beside it, or Escape. It isn't modal: on a phone
 * Connect's bar of apps comes and goes with it, under it, and has to stay
 * visible and usable.
 *
 * No Radix dialog: that puts something at both ends of <body> each time it
 * opens, and the browser goes over the styles of the whole page for it before
 * the first movement.
 */
export function SidebarDrawer(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  side: "left" | "right";
  width: string;
  children: ReactNode;
}) {
  const { open, onOpenChange, side } = props;
  const close = () => onOpenChange(false);
  const beside = useSwipe(open, side, close);
  const panel = useSwipe(open, side, close);
  const state = useSlide(open);
  const content = useRef<HTMLDivElement>(null);
  const follow = panel.ref;
  const place = useCallback(
    (area: HTMLDivElement | null) => {
      content.current = area;
      return follow(area);
    },
    [follow],
  );
  const bottom = useBarOver(open);
  // Its first button would show a focus ring after a swipe.
  useEffect(() => {
    if (open) content.current?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    // A menu or a dialog over it closes first, by itself.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented)
        onOpenChange(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);
  // The entry of the page that is open leads nowhere.
  const onClickCapture = (event: MouseEvent) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    const link = (event.target as Element).closest("a");
    if (link?.href !== window.location.href) return;
    event.preventDefault();
    close();
  };
  // In a place of its own, or the page beside it would be the last child or
  // not by turns, which costs the same as above.
  return (
    <div className="contents">
      <div
        {...beside}
        aria-hidden
        data-slot="sidebar-scrim"
        onClick={close}
        className={cn(
          "fixed inset-0 z-45 bg-black/50 motion-safe:transition-opacity motion-safe:duration-250",
          !open && "pointer-events-none opacity-0",
        )}
      />
      {state && (
        <div
          {...panel}
          ref={place}
          role="dialog"
          aria-label="Sidebar"
          tabIndex={-1}
          data-state={state}
          data-sidebar="sidebar"
          data-slot="sidebar"
          data-mobile="true"
          // Until it is gone, Connect's bar of apps shows with it (style.css).
          data-iy-sidebar-open=""
          className={cn(
            "fixed top-0 z-50 flex w-(--sidebar-width) max-w-[85%] flex-col bg-sidebar text-sidebar-foreground shadow-lg outline-none ease-out motion-safe:duration-250 motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=open]:animate-in",
            side === "left"
              ? "left-0 border-r data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left"
              : "right-0 border-l data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right",
          )}
          style={{ "--sidebar-width": props.width, bottom } as CSSProperties}
          onClickCapture={onClickCapture}
        >
          {props.children}
        </div>
      )}
    </div>
  );
}
