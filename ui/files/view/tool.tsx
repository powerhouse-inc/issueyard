import type { ReactNode } from "react";
import { Button } from "../../components/ui/button.js";
import { cn } from "../../lib/utils.js";

/** A button of the viewer, large enough for a finger on a phone. */
export function Tool(props: {
  label: string;
  /** For one that is on or off. */
  on?: boolean;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      size="icon"
      variant={props.on ? "secondary" : "ghost"}
      aria-label={props.label}
      title={props.label}
      aria-pressed={props.on}
      disabled={props.disabled}
      onClick={props.onClick}
      className={cn("size-9 shrink-0 max-md:size-11", props.className)}
    >
      {props.children}
    </Button>
  );
}
