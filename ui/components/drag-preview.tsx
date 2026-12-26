import { DragOverlay } from "@dnd-kit/core";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { portalContainer } from "../lib/portal.js";

/** What follows the pointer during a drag. dnd-kit places it against the
 * window, and in a drive the app's own box takes the window's place
 * (editors/workspace-app/editor.tsx), so there it renders outside that box. */
export function DragPreview(props: { children: ReactNode }) {
  const box = portalContainer();
  const overlay = (
    <DragOverlay dropAnimation={null}>{props.children}</DragOverlay>
  );
  return box ? createPortal(overlay, box) : overlay;
}
