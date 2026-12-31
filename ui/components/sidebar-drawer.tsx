import * as SheetPrimitive from "@radix-ui/react-dialog";
import {
  useLayoutEffect,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useSwipe } from "../lib/swipe.js";
import { cn } from "../lib/utils.js";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "./ui/sheet.js";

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
 * a swipe back, a tap beside it, or Escape. It renders in the app's box and
 * not in <body>, and isn't modal: on a phone Connect's bar of apps comes and
 * goes with it, under it, and has to stay visible and usable.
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
  const bottom = useBarOver(open);
  // The entry of the page that is open leads nowhere.
  const onClickCapture = (event: MouseEvent) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    const link = (event.target as Element).closest("a");
    if (link?.href !== window.location.href) return;
    event.preventDefault();
    close();
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange} modal={false}>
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
      <SheetPrimitive.Content
        {...panel}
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
        // Its first button would show a focus ring after a swipe.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <SheetHeader className="sr-only">
          <SheetTitle>Sidebar</SheetTitle>
          <SheetDescription>Displays the mobile sidebar.</SheetDescription>
        </SheetHeader>
        {props.children}
      </SheetPrimitive.Content>
    </Sheet>
  );
}
