// The route's workspace as the list screens read it, derived from the one
// provided by ui/lib/workspace-context.tsx.
import { useMemo, useRef } from "react";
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

/**
 * The open workspace; null outside a workspace route or while it loads. It
 * stays the same object while only issues change, unless an agent's session in
 * one does: the lists have their rows from the index, and drew every card again
 * for each change in any issue.
 */
export function useViewsWorkspace(): ViewsWorkspace | null {
  const data = useOptionalWorkspace();
  const newest = useRef(data);
  newest.current = data;
  const last = useRef<{ data: WorkspaceData; views: ViewsWorkspace }>(null);
  return useMemo(() => {
    if (!data) return null;
    const views: ViewsWorkspace = {
      ...viewsWorkspace(data),
      openSubIssues: (id) => openSubIssues(id, newest.current ?? data),
    };
    const old = last.current;
    const same =
      old?.data.driveId === data.driveId &&
      old.data.slug === data.slug &&
      old.data.workspace === data.workspace &&
      old.data.projects === data.projects &&
      old.data.me === data.me &&
      old.data.role === data.role &&
      sameSessions(old.views.sessions, views.sessions);
    last.current = { data, views: same ? old.views : views };
    return last.current.views;
  }, [data]);
}
