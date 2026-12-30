import { Target } from "lucide-react";
import { useCallback } from "react";
import { cn } from "../../lib/utils.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import { useIssueWriter } from "../issue/writer.js";
import { useInitiativesApi } from "./api.js";
import { InitiativePicker } from "./initiative-picker.js";
import { linkProject } from "./link-project.js";

/** The New issue dialog's Initiative pill. It only picks; `useLinkInitiativeProject` links the project once the issue exists. */
export function InitiativePill(props: {
  projectId: string;
  value: string | null;
  onChange: (initiativeId: string | null) => void;
}) {
  const data = useOptionalWorkspace();
  if (!data) return null;
  return (
    <InitiativePicker
      workspaceId={data.workspace.header.id}
      projectId={props.projectId}
      value={props.value}
      onChange={(initiativeId) => props.onChange(initiativeId)}
      trigger={({ name, loading }) => {
        const label = t("initiatives.pill.label");
        const value =
          props.value &&
          (name ??
            t(
              loading
                ? "initiatives.picker.loading"
                : "initiatives.picker.none",
            ));
        return (
          <button
            type="button"
            aria-label={
              value ? t("issue.new.property", { name: label, value }) : label
            }
            className={cn(
              "iy-property inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-sm px-2 text-xs hover:bg-accent max-md:min-h-10",
              name ? "bg-muted" : "text-muted-foreground",
            )}
          >
            <Target aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{value ?? label}</span>
          </button>
        );
      }}
    />
  );
}

/**
 * Adds the created issue's project to its initiative when the initiative
 * doesn't list it (09 "Issues and projects"), with the toast. The New
 * issue dialog calls it after the issue is created, for the final project,
 * so cancelling or changing the project leaves no stray link. Resolves to
 * false when the link failed, which its toast has already said.
 */
export function useLinkInitiativeProject() {
  const data = useOptionalWorkspace();
  const writer = useIssueWriter();
  const api = useInitiativesApi();
  return useCallback(
    async (initiativeId: string, projectId: string): Promise<boolean> => {
      if (!data || !api) return true;
      const detail = await api
        .detail(data.workspace.header.id, initiativeId)
        .catch(() => null);
      if (!detail || detail.initiative.projectIds.includes(projectId))
        return true;
      return linkProject({
        writer,
        initiativeId,
        projectId,
        projectName:
          data.projects.find((p) => p.header.id === projectId)?.state.global
            .name ?? "",
        initiativeName: detail.initiative.title,
      });
    },
    [data, api, writer],
  );
}
