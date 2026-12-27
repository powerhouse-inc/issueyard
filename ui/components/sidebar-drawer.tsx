import * as SheetPrimitive from "@radix-ui/react-dialog";
import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { useSwipe } from "../lib/swipe.js";
import { cn } from "../lib/utils.js";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "./ui/sheet.js";

/**
 * The sidebar below 768 px (12 §7): it slides in over the page, and out with
 * a swipe back, a tap beside it, or Escape. It renders in the app's box and
 * not in <body>, and isn't modal: on a phone Connect shows its bar of apps
 * under that box, and the bar has to stay visible and usable.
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
        // Connect's apps then show in a bar under the app (style.css).
        data-iy-sidebar-open={open ? "" : undefined}
        onClick={close}
        className={cn(
          "fixed inset-0 z-50 bg-black/50 motion-safe:transition-opacity motion-safe:duration-250",
          !open && "pointer-events-none opacity-0",
        )}
      />
      <SheetPrimitive.Content
        {...panel}
        data-sidebar="sidebar"
        data-slot="sidebar"
        data-mobile="true"
        className={cn(
          "fixed inset-y-0 z-50 flex h-full w-(--sidebar-width) max-w-[85%] flex-col bg-sidebar text-sidebar-foreground shadow-lg outline-none ease-out motion-safe:duration-250 motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=open]:animate-in",
          side === "left"
            ? "left-0 border-r data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left"
            : "right-0 border-l data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right",
        )}
        style={{ "--sidebar-width": props.width } as CSSProperties}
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
