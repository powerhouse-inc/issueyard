import { useState } from "react";
import { memberLabel } from "../../../document-models/shared/handles.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import { shortAddress } from "../../lib/short-address.js";
import type { WorkspaceDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";

export const sentenceOf = (failure: unknown) =>
  errorSentence(errorCodeOf(failure as Error));

/** Whoever answers for a webhook; a short address when they left. */
export function memberName(workspace: WorkspaceDocument, address: string) {
  const member = workspace.state.global.members.find(
    (one) => one.address.toLowerCase() === address.toLowerCase(),
  );
  return member ? memberLabel(member) : shortAddress(address);
}

/** Asks before something that can't be taken back, and says why it failed. */
export function ConfirmWebhook<T>(props: {
  title: string;
  body: string;
  confirm: string;
  run: () => Promise<T>;
  onClose: () => void;
  onDone: (answer: T) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = async () => {
    setBusy(true);
    setError(undefined);
    try {
      props.onDone(await props.run());
    } catch (failure) {
      setError(sentenceOf(failure));
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.body}</DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-xs text-destructive-text">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => void run()}
          >
            {props.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
