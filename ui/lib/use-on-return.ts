import { useEffect } from "react";

/**
 * Runs `again` when somebody comes back to the window, such as from the
 * terminal where they have just tried something out.
 */
export function useOnReturn(again: () => void): void {
  useEffect(() => {
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [again]);
}
