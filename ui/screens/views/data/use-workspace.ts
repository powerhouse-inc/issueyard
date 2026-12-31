// The route's workspace as the list screens read it, derived from the one
// provided by ui/lib/workspace-context.tsx.
import { useMemo } from "react";
import { useOptionalWorkspace } from "../../../lib/workspace-context.js";
import type { WorkspaceData } from "../../../lib/workspace.js";
import { openSubIssues } from "../../issue/open-sub-issues.js";
import { viewsWorkspace, type ViewsWorkspace } from "../model/workspace.js";

type Sessions = ViewsWorkspace["sessions"];

const sameSessions = (old: Sessions, next: Sessions) =>
  old?.size === next?.size &&
  [...(next ?? [])].every(
    ([id, list]) => JSON.stringify(old?.get(id)) === JSON.stringify(list),
  );

/** What was made of the workspace last. Every part of the page reads the same one. */
let last: { data: WorkspaceData; views: ViewsWorkspace } | undefined;

/**
 * Stays the same object while only issues change, unless an agent's session in
 * one does: the lists have their rows from the index, and drew every card again
 * for each change in any issue.
 */
function viewsOf(data: WorkspaceData): ViewsWorkspace {
  if (last?.data === data) return last.views;
  const views = viewsWorkspace(data);
  if (
    last?.data.driveId === data.driveId &&
    last.data.slug === data.slug &&
    last.data.workspace === data.workspace &&
    last.data.projects === data.projects &&
    last.data.me === data.me &&
    last.data.role === data.role &&
    sameSessions(last.views.sessions, views.sessions)
  ) {
    last.data = data;
    return last.views;
  }
  const made = { data, views };
  // Asked later, about the issues as they are then.
  views.openSubIssues = (id) => openSubIssues(id, made.data);
  last = made;
  return views;
}

/** The open workspace; null outside a workspace route or while it loads. */
export function useViewsWorkspace(): ViewsWorkspace | null {
  const data = useOptionalWorkspace();
  return useMemo(() => (data ? viewsOf(data) : null), [data]);
}
