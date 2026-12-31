/** Downloads a file, and asks first where opening it could run code. */
import { useCallback, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { sentenceFor } from "../../lib/errors.js";
import { t } from "../../strings/index.js";
import { isRisky, saveBlob } from "../files.js";

type Asked = { name: string; load: () => Promise<Blob> };

function save({ name, load }: Asked) {
  load().then(
    (blob) => saveBlob(blob, name),
    (error: unknown) =>
      toast.error(sentenceFor(error, t("files.download.what", { name }))),
  );
}

/** `question` has to be rendered: it is the dialog that asks. */
export function useDownload(): {
  download: (name: string, load: () => Promise<Blob>) => void;
  question: ReactNode;
} {
  const [asked, ask] = useState<Asked>();
  const download = useCallback((name: string, load: Asked["load"]) => {
    if (isRisky(name)) ask({ name, load });
    else save({ name, load });
  }, []);
  const question = asked && (
    <Dialog open onOpenChange={(open) => !open && ask(undefined)}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle className="leading-snug wrap-anywhere">
            {t("files.risky.title", { name: asked.name })}
          </DialogTitle>
          <DialogDescription>{t("files.risky.body")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="ghost"
            className="max-md:h-11"
            onClick={() => ask(undefined)}
          >
            {t("common.cancel")}
          </Button>
          <Button
            className="max-md:h-11"
            onClick={() => {
              save(asked);
              ask(undefined);
            }}
          >
            {t("files.risky.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { download, question };
}
