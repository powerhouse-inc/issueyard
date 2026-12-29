/** The colors a label gets when nobody picks one. */
export const LABEL_COLORS = [
  "#ef4444",
  "#f97316",
  "#f59e0b",
  "#84cc16",
  "#22c55e",
  "#14b8a6",
  "#06b6d4",
  "#3b82f6",
  "#6366f1",
  "#8b5cf6",
  "#d946ef",
  "#ec4899",
] as const;

/** Far steps through the palette, so that neighbors in a list look different. */
const STEP = 5;

/** The next color that no label of the project has; any once all are taken. */
export function nextLabelColor(labels: readonly { color: string }[]): string {
  const taken = new Set(labels.map((label) => label.color.toLowerCase()));
  const order = LABEL_COLORS.map(
    (_, at) => LABEL_COLORS[(at * STEP) % LABEL_COLORS.length],
  );
  return (
    order.find((color) => !taken.has(color)) ??
    order[labels.length % order.length]
  );
}
