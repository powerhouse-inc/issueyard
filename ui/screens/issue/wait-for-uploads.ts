import { useEffect, useEffectEvent, useState } from "react";
import { t } from "../../strings/index.js";
import type { Upload } from "./uploads.js";

const isStuck = ({ status }: Upload) => status === "error" || status === "asks";

/**
 * Something that waits until all files are up: creating an issue, or ending
 * the edit of a plan. A file that fails, or asks, ends the wait and says so.
 */
export function useWaitForUploads(options: {
  uploads: readonly Upload[];
  /** What a wait is for, in words. */
  waiting: string;
  /** Someone asked for it, and every file is up. */
  onReady: () => void;
}) {
  const { uploads, waiting, onReady } = options;
  const [wanted, setWanted] = useState<"waits" | "stuck" | "ready" | null>(
    null,
  );
  const stuck = uploads.filter(isStuck);
  const underWay = uploads.filter(
    (upload) => upload.status !== "done" && !isStuck(upload),
  );
  const step =
    stuck.length > 0 ? "stuck" : underWay.length > 0 ? "waits" : "ready";

  // Adjusted during render, as React does for state that follows props.
  if (wanted === "waits" && step !== "waits") setWanted(step);
  const isReady = wanted === "ready";
  const goOn = useEffectEvent(onReady);
  useEffect(() => {
    if (isReady) goOn();
  }, [isReady]);

  const failed = stuck.filter(({ status }) => status === "error").length;
  return {
    /** Does it now, or as soon as the files are up. */
    submit: () => {
      if (step === "ready") onReady();
      else setWanted(step);
    },
    /** Nobody wants it any longer. */
    forget: () => setWanted(null),
    isWaiting: wanted === "waits",
    waitingFor: underWay.length,
    /** Why it isn't done yet, once someone asked for it. */
    why:
      wanted === "waits"
        ? waiting
        : wanted === "stuck" && stuck.length > 0
          ? failed > 0
            ? t("uploads.wait.failed", { count: failed })
            : t("uploads.wait.asks")
          : undefined,
  };
}
