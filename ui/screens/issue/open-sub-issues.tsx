// The question before a parent is set to Done while sub-issues of it are
// still open (05 "Sub-issues"): one dialog for an issue's status control, a
// drop and a bulk change.
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import type { StatusCategory } from "../../lib/index-api.js";
import { isClosed, shownStatus } from "../../lib/statuses.js";
import { issueKey, type WorkspaceData } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { childrenOf } from "./tree.js";

export type OpenSubIssue = { id: string; key: string; title: string };

/** An issue about to be done: the name of that status, and what stays open. */
export type DoneParent = {
  key: string;
  status: string;
  open: readonly OpenSubIssue[];
};

const SHOWN = 5;

export const becomesDone = (
  from: StatusCategory | null | undefined,
  to: StatusCategory | null | undefined,
) => to === "COMPLETED" && from !== "COMPLETED";

/** What stays open under a done issue: nothing where the project closes it too. */
export function openSubIssues(
  id: string,
  { issues, projects }: Pick<WorkspaceData, "issues" | "projects">,
): OpenSubIssue[] {
  return childrenOf(id, issues).flatMap((child) => {
    const { archivedAt, number, projectId, statusId, title } =
      child.state.global;
    const project = projects.find((one) => one.header.id === projectId)?.state
      .global;
    if (
      archivedAt ||
      !project ||
      project.automation.closeChildrenWhenParentCloses ||
      isClosed(shownStatus(project, statusId)?.category ?? "UNSTARTED")
    )
      return [];
    const key = issueKey(project.key, number, child.header.id);
    return [{ id: child.header.id, key, title }];
  });
}

/**
 * `confirm(parents)` resolves true at once when nothing stays open, otherwise
 * after the dialog's answer. Render `dialog` once where the hook is used.
 */
export function useDoneConfirm(): {
  confirm: (parents: readonly DoneParent[]) => Promise<boolean>;
  dialog: ReactNode;
} {
  const [asked, setAsked] = useState<readonly DoneParent[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const resolver = useRef<(ok: boolean) => void>(undefined);
  const confirm = useCallback((parents: readonly DoneParent[]) => {
    const unfinished = parents.filter(({ open }) => open.length > 0);
    if (unfinished.length === 0) return Promise.resolve(true);
    setAsked(unfinished);
    setIsOpen(true);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);
  const answer = (ok: boolean) => {
    setIsOpen(false);
    resolver.current?.(ok);
    resolver.current = undefined;
  };
  const open = asked.flatMap((parent) => parent.open);
  const status = asked[0]?.status ?? "";
  const dialog = (
    <Dialog open={isOpen} onOpenChange={(next) => !next && answer(false)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t("issue.done.title", { count: open.length })}
          </DialogTitle>
          <DialogDescription>
            {asked.length === 1
              ? t("issue.done.body", {
                  key: asked[0].key,
                  status,
                  count: open.length,
                })
              : t("issue.done.bodyMany", { status })}
          </DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-1.5 text-sm">
          {open.slice(0, SHOWN).map(({ id, key, title }) => (
            <li key={id} className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {key}
              </span>
              <span className="truncate">{title}</span>
            </li>
          ))}
          {open.length > SHOWN && (
            <li className="text-xs text-muted-foreground">
              {t("issue.done.more", { count: open.length - SHOWN })}
            </li>
          )}
        </ul>
        <DialogFooter>
          <Button variant="ghost" onClick={() => answer(false)}>
            {t("issue.done.cancel")}
          </Button>
          <Button onClick={() => answer(true)}>
            {t("issue.done.submit", { status })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { confirm, dialog };
}
