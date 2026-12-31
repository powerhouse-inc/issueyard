const told = new WeakSet<object>();

/** Puts what went wrong in the browser's console, once: on the page people read only a sentence. */
export function tell(error: unknown): void {
  if (typeof error === "object" && error !== null) {
    if (told.has(error)) return;
    told.add(error);
  }
  console.error("[issueyard]", error);
}
