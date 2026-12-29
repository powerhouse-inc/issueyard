import { useDispatch } from "../../lib/reactor.js";
import { Project } from "document-models/project";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { nextLabelColor } from "../../../document-models/shared/label-colors.js";
import { ColorInput, CommitInput } from "../../components/commit-input.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select.js";
import { at, dispatchAsync, newId, type Dispatch } from "../../lib/dispatch.js";
import type { IndexApi } from "../../lib/index-api.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import {
  atLeast,
  type Label,
  type ProjectAction,
  type ProjectDocument,
  type Role,
  type IssueDocument,
} from "../../lib/workspace.js";
import { useProject, useWorkspace } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import { SettingsGroup, SettingsPage, useSaveState } from "./layout.js";
import { CompactEmpty } from "../../shell/empty-state.js";
import { starterLabels } from "../issue/label-picker.js";

const NO_GROUP = "none";
const NEW_GROUP_COLOR = "#6b7280";

export function ProjectLabelsRoute() {
  const project = useProject();
  const { workspace, role, issues } = useWorkspace();
  const [, dispatch] = useDispatch(project);
  return (
    <ProjectLabels
      project={project}
      workspaceId={workspace.header.id}
      issues={issues}
      role={role}
      dispatch={dispatch}
      api={useIndexApi()}
    />
  );
}

/** Issue counts per label: the index's when it answers, else this device's issues. */
function useLabelCounts(props: {
  api: IndexApi | undefined;
  workspaceId: string;
  project: ProjectDocument;
  issues: IssueDocument[];
}) {
  const projectId = props.project.header.id;
  const [indexed, setIndexed] = useState<Map<string, number>>();
  const { api, workspaceId } = props;
  useEffect(() => {
    let current = true;
    api?.issueCounts({ workspaceId, projectId }).then(
      (counts) =>
        current &&
        setIndexed(new Map(counts.byLabel.map((c) => [c.id, c.count]))),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [api, workspaceId, projectId]);
  return (labelId: string) =>
    indexed?.get(labelId) ??
    props.issues.filter(
      (t) =>
        t.state.global.projectId === projectId &&
        t.state.global.labelIds.includes(labelId),
    ).length;
}

/**
 * Project → Labels (05 "Labels"): labels in their groups, created, renamed,
 * recolored, grouped, described and deleted; groups created, renamed,
 * recolored and deleted, which ungroups their labels.
 */
export function ProjectLabels(props: {
  project: ProjectDocument;
  workspaceId: string;
  issues: IssueDocument[];
  role: Role | null;
  dispatch: Dispatch<ProjectAction>;
  api: IndexApi | undefined;
}) {
  const { state, save } = useSaveState();
  const [deleting, setDeleting] = useState<Label>();
  const p = props.project.state.global;
  const canEdit = atLeast(props.role, "admin");
  const count = useLabelCounts(props);
  const run = (action: ProjectAction) =>
    void save(() => dispatchAsync(props.dispatch, action));
  const updateLabel = (label: Label, patch: Partial<Label>) =>
    run(
      Project.actions.updateLabel({
        id: label.id,
        name: label.name,
        color: label.color,
        groupId: label.groupId,
        description: label.description,
        ...patch,
        at: at(),
      }),
    );
  const sections = [
    ...p.labelGroups.map((group) => ({
      group,
      labels: p.labels.filter((l) => l.groupId === group.id),
    })),
    {
      group: undefined,
      labels: p.labels.filter(
        (l) => !l.groupId || !p.labelGroups.some((g) => g.id === l.groupId),
      ),
    },
  ];
  return (
    <SettingsPage
      title={t("settings.labels")}
      description={t("settings.project.labels.description")}
      save={state}
      action={
        canEdit && (
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                run(
                  Project.actions.createLabelGroup({
                    id: newId(),
                    name: t("settings.project.labels.newGroupName"),
                    color: NEW_GROUP_COLOR,
                    at: at(),
                  }),
                )
              }
            >
              {t("settings.project.labels.newGroup")}
            </Button>
            <Button
              size="sm"
              onClick={() =>
                run(
                  Project.actions.createLabel({
                    id: newId(),
                    name: uniqueName(
                      t("settings.project.labels.newLabelName"),
                      p.labels,
                    ),
                    color: nextLabelColor(p.labels),
                    at: at(),
                  }),
                )
              }
            >
              <Plus aria-hidden />
              {t("settings.project.labels.newLabel")}
            </Button>
          </div>
        )
      }
    >
      {sections.map(({ group, labels }) => (
        <SettingsGroup
          key={group?.id ?? NO_GROUP}
          title={group ? group.name : t("settings.project.labels.ungrouped")}
          description={canEdit || group ? undefined : t("settings.adminsOnly")}
          action={
            group &&
            canEdit && (
              <div className="flex items-center gap-1">
                <CommitInput
                  aria-label={t("settings.project.labels.groupName")}
                  value={group.name}
                  maxLength={50}
                  className="h-8 w-40"
                  onCommit={(name) =>
                    run(
                      Project.actions.updateLabelGroup({
                        id: group.id,
                        name,
                        color: group.color,
                        at: at(),
                      }),
                    )
                  }
                />
                <ColorInput
                  label={t("settings.project.labels.groupColor", {
                    name: group.name,
                  })}
                  value={group.color}
                  onCommit={(color) =>
                    run(
                      Project.actions.updateLabelGroup({
                        id: group.id,
                        name: group.name,
                        color,
                        at: at(),
                      }),
                    )
                  }
                />
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label={t("settings.project.labels.deleteGroup", {
                    name: group.name,
                  })}
                  onClick={() =>
                    run(
                      Project.actions.deleteLabelGroup({
                        id: group.id,
                        at: at(),
                      }),
                    )
                  }
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
            )
          }
        >
          {labels.length === 0 &&
            (group || p.labels.length > 0 ? (
              <p className="py-1.5 text-xs text-muted-foreground">
                {t(
                  group
                    ? "settings.project.labels.emptyGroup"
                    : "settings.project.labels.allGrouped",
                )}
              </p>
            ) : (
              <CompactEmpty art="empty">
                {t("settings.project.labels.empty")}
              </CompactEmpty>
            ))}
          {p.labels.length === 0 && !group && canEdit && (
            <div className="flex justify-center pb-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void save(async () => {
                    for (const action of starterLabels())
                      await dispatchAsync(props.dispatch, action);
                  })
                }
              >
                {t("issue.labels.starters")}
              </Button>
            </div>
          )}
          {labels.map((label) => (
            <div
              key={label.id}
              data-testid={`label-row-${label.name}`}
              className="-mx-2 flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent max-sm:flex-wrap max-sm:gap-y-1"
            >
              <ColorInput
                label={t("settings.project.labels.color", { name: label.name })}
                value={label.color}
                disabled={!canEdit}
                onCommit={(color) => updateLabel(label, { color })}
              />
              <CommitInput
                aria-label={t("settings.project.labels.name")}
                value={label.name}
                maxLength={50}
                disabled={!canEdit}
                className="h-8 w-40 border-transparent bg-transparent shadow-none hover:border-input max-sm:w-0 max-sm:flex-1"
                onCommit={(name) => updateLabel(label, { name })}
              />
              <CommitInput
                aria-label={t("settings.project.labels.labelDescription", {
                  name: label.name,
                })}
                value={label.description ?? ""}
                allowEmpty
                maxLength={100}
                disabled={!canEdit}
                placeholder={t(
                  "settings.project.labels.descriptionPlaceholder",
                )}
                className="h-8 flex-1 border-transparent bg-transparent text-muted-foreground shadow-none hover:border-input max-sm:order-2 max-sm:ms-9"
                onCommit={(description) =>
                  updateLabel(label, { description: description || null })
                }
              />
              {p.labelGroups.length > 0 && (
                <Select
                  disabled={!canEdit}
                  value={label.groupId ?? NO_GROUP}
                  onValueChange={(value) =>
                    updateLabel(label, {
                      groupId: value === NO_GROUP ? null : value,
                    })
                  }
                >
                  <SelectTrigger
                    size="sm"
                    className="w-32 max-sm:order-2"
                    aria-label={t("settings.project.labels.group", {
                      name: label.name,
                    })}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_GROUP}>
                      {t("settings.project.labels.noGroup")}
                    </SelectItem>
                    {p.labelGroups.map((g) => (
                      <SelectItem key={g.id} value={g.id}>
                        {g.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {/* On a phone, what comes in order 2 has a line of its own. */}
              <span aria-hidden className="order-1 w-full sm:hidden" />
              <span className="w-16 shrink-0 text-end text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                {t("settings.project.labels.count", { count: count(label.id) })}
              </span>
              {canEdit && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label={t("settings.project.labels.delete", {
                    name: label.name,
                  })}
                  onClick={() => setDeleting(label)}
                >
                  <Trash2 aria-hidden />
                </Button>
              )}
            </div>
          ))}
        </SettingsGroup>
      ))}
      <Dialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(undefined)}
      >
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>
              {t("settings.project.labels.deleteTitle", {
                name: deleting?.name ?? "",
              })}
            </DialogTitle>
            <DialogDescription>
              {t("settings.project.labels.deleteBody", {
                count: deleting ? count(deleting.id) : 0,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleting(undefined)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (deleting)
                  run(
                    Project.actions.deleteLabel({ id: deleting.id, at: at() }),
                  );
                setDeleting(undefined);
              }}
            >
              {t("common.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsPage>
  );
}

/** `base`, or `base 2`, `base 3`… when a label already has that name (names are unique ignoring case). */
function uniqueName(base: string, labels: readonly Label[]) {
  const taken = new Set(labels.map((l) => l.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`.toLowerCase())) n++;
  return `${base} ${n}`;
}
