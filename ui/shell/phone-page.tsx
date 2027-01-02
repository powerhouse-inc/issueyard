import { useEffect, type ReactNode } from "react";
import { useSidebar } from "../components/ui/sidebar.js";
import { useBack } from "../lib/back.js";
import { useBehindBody, useStanding } from "../lib/slide.js";
import { clearEdge } from "../lib/phone-edge.js";
import { useSwipe } from "../lib/swipe.js";

/**
 * The part of the shell beside the sidebar. Below 768 px the sidebar is a
 * drawer over it: a swipe to the right opens that from anywhere on the page,
 * and going back closes it.
 */
export function PhonePage(props: { children: ReactNode }) {
  const { isMobile, openMobile, setOpenMobile } = useSidebar();
  const covered = isMobile && openMobile;
  const swipe = useSwipe(isMobile && !openMobile, "right", () => {
    // The keyboard would cover the sidebar.
    (document.activeElement as HTMLElement | null)?.blur();
    setOpenMobile(true);
  });
  const { behind, standing } = useStanding(covered);
  useBack(standing > 0, () => setOpenMobile(false), standing);
  useBehindBody();
  useEffect(() => clearEdge, []);
  return (
    <div
      {...swipe}
      data-slot="shell-content"
      inert={behind}
      className="flex min-w-0 flex-1 flex-col bg-background text-foreground"
    >
      {props.children}
    </div>
  );
}
