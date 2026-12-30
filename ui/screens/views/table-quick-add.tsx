// The last row of each section (06 "Table"): a quiet "New issue" that turns
// into a title field, and stays one until it is left empty.
import { Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import { t } from "../../strings/index.js";
import { useCreateIssue } from "./data/create-issue.js";
import type { LoadedGroup } from "./model/compose.js";

/** Starts where the rows' status icons do: after the checkbox column, or the phone's edge. */
const START = "ps-11 pointer-coarse:ps-12 max-sm:ps-3!";

export function QuickAdd(props: { group: LoadedGroup }) {
  const create = useCreateIssue();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`flex h-10 w-full items-center gap-2 text-start text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset ${START}`}
      >
        <Plus aria-hidden className="size-3.5" />
        {t("views.table.quickAdd")}
      </button>
    );
  return (
    <form
      className={`flex h-10 items-center gap-2 pe-3 ${START}`}
      onSubmit={(event) => {
        event.preventDefault();
        const text = title.trim();
        if (!text || busy) return;
        setBusy(true);
        void create({
          title: text,
          groupKey: props.group.key,
          subGroupKey: props.group.subKey,
        })
          .then(() => setTitle(""))
          .catch((error: Error) =>
            toast.error(errorSentence(errorCodeOf(error))),
          )
          .finally(() => setBusy(false));
      }}
    >
      <Plus aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <input
        // It takes the place of the button that was just pressed.
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onBlur={() => !title.trim() && !busy && setOpen(false)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          setTitle("");
          setOpen(false);
        }}
        aria-label={t("views.table.quickAdd")}
        placeholder={t("issue.new.titlePlaceholder")}
        className="h-8 min-w-0 flex-1 rounded-sm bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        // Not `disabled`, which would take the focus from the next title.
        readOnly={busy}
      />
    </form>
  );
}
