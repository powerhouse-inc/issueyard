/** What shows where a file isn't there yet, or can't be had: never an endless "Loading…". */
import { RotateCw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../components/ui/button.js";
import { Skeleton } from "../../components/ui/skeleton.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import { loadAgain } from "./bytes.js";
import { useFailed, type Bytes } from "./use-file.js";

/** So many loads fail before it says that the file isn't ready. */
const PATIENT = 3;

/** How a load goes, in words. */
export function statusText(bytes: Bytes): string {
  if (bytes.is === "failed") return t("files.failed");
  if (bytes.is === "offline") return t("issue.attachment.unavailable");
  if (bytes.is === "loading" && bytes.tries >= PATIENT)
    return t("files.waiting");
  if (bytes.is === "loading" && bytes.percent !== undefined)
    return t("files.loadingPercent", { percent: bytes.percent });
  return t("issue.attachment.loading");
}

/** Fills the place of a preview until there is one. */
export function StatusTile(props: { bytes: Bytes; children?: ReactNode }) {
  const { bytes } = props;
  const waits = bytes.is !== "failed" && bytes.is !== "offline";
  return (
    <span className="relative flex size-full flex-col items-center justify-center gap-1 bg-background px-2 text-center text-[11px] leading-4 text-muted-foreground">
      {waits && <Skeleton className="absolute inset-0 rounded-none" />}
      {props.children}
      <span className="relative">{statusText(bytes)}</span>
    </span>
  );
}

/** "Try again" at the foot of a card whose file couldn't be loaded. */
export function TryAgain(props: {
  file: { ref: string; name: string };
  className?: string;
}) {
  const failed = useFailed(props.file.ref);
  if (!failed) return null;
  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      className={cn("max-md:h-11", props.className)}
      aria-label={t("files.againFor", { name: props.file.name })}
      onClick={() => loadAgain(props.file.ref)}
    >
      <RotateCw aria-hidden />
      {t("files.again")}
    </Button>
  );
}
