import type { ErrorComponentProps } from "@tanstack/react-router";
import { Failure } from "../components/failure.js";
import { Button } from "../components/ui/button.js";
import { rawError } from "../lib/errors.js";
import { t } from "../strings/index.js";

/** A page that broke while it was drawn. The router's own box would show the raw error. */
export function PageFailed({ error }: Pick<ErrorComponentProps, "error">) {
  return (
    <div className="p-6">
      <Failure
        size="page"
        title={t("pageFailed.title")}
        text={t("pageFailed.body")}
        details={[[t("failure.error"), rawError(error)]]}
        action={
          <Button onClick={() => window.location.reload()}>
            {t("pageFailed.reload")}
          </Button>
        }
      />
    </div>
  );
}
