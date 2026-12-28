import type { Priority } from "../lib/index-api.js";
import { cn } from "../lib/utils.js";

const COLOR: Record<Priority, string> = {
  URGENT: "text-priority-urgent",
  HIGH: "text-priority-high",
  MEDIUM: "text-priority-medium",
  LOW: "text-priority-low",
  NONE: "text-priority-none",
};

const FILLED: Record<Priority, number> = {
  URGENT: 3,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
  NONE: 0,
};

/**
 * A priority icon (12 §3.3): three ascending bars, filled 1, 2 or 3 for low,
 * medium and high; urgent is a rounded square with `!`; none is three empty
 * ascending bars.
 */
export function PriorityIcon(props: {
  priority: Priority;
  className?: string;
  label?: string;
}) {
  const { priority } = props;
  return (
    <svg
      viewBox="0 0 14 14"
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : true}
      data-priority={priority}
      className={cn("size-3.5 shrink-0", COLOR[priority], props.className)}
    >
      {priority === "URGENT" ? (
        <>
          <rect x="1" y="1" width="12" height="12" rx="3" fill="currentColor" />
          <path
            d="M7 3.8v4.1M7 10.1v.1"
            stroke="var(--background)"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </>
      ) : priority === "NONE" ? (
        [0, 1, 2].map((i) => (
          <rect
            key={i}
            x={2 + i * 4}
            y={9.5 - i * 3}
            width="2"
            height={3 + i * 3}
            rx="0.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.1"
          />
        ))
      ) : (
        [0, 1, 2].map((i) => (
          <rect
            key={i}
            x={1.5 + i * 4}
            y={9 - i * 3}
            width="3"
            height={4 + i * 3}
            rx="1"
            fill="currentColor"
            fillOpacity={i < FILLED[priority] ? 1 : 0.3}
          />
        ))
      )}
    </svg>
  );
}
