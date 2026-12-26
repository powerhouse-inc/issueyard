/**
 * One JSON line (17 "Logging") with ids and counts. An address, a secret, a
 * title or an error's own text never gets here (14 §7).
 */
export function logWebhooks(
  event: string,
  fields: Record<string, string | number | null>,
  level: "info" | "warn" = "info",
): void {
  const wanted = process.env.LOG_LEVEL;
  if (wanted === "silent" || wanted === "error") return;
  if (wanted === "warn" && level === "info") return;
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    component: "webhooks",
    event,
    ...fields,
  });
  if (level === "warn") console.warn(line);
  else console.log(line);
}

/** What kind of error it was; its message could quote what was being stored. */
export const kindOf = (error: unknown): string => {
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown };
  return [name, code].filter((one) => typeof one === "string").join(" ");
};
