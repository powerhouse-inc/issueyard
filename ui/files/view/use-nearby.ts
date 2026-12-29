import { useEffect, useState } from "react";

/**
 * Whether `node` is on the screen, or close to it. Files load only then, so a
 * long list or plan doesn't load all of them at once. With `once` it stays
 * true. Without IntersectionObserver (tests) everything counts as near.
 */
export function useNearby(node: Element | null, once = false): boolean {
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setNear(true);
          if (once) observer.disconnect();
        } else if (!once) setNear(false);
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, once]);
  return near;
}
