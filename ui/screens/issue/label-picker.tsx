import { Project } from "document-models/project";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { nextLabelColor } from "../../../document-models/shared/label-colors.js";
import { Button } from "../../components/ui/button.js";
import { at, dispatchAsync, newId, type Dispatch } from "../../lib/dispatch.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import { useDispatch } from "../../lib/reactor.js";
import type {
  Label,
  ProjectAction,
  ProjectDocument,
} from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { Picker, type PickerItem } from "./picker.js";

/** GitHub's limit for a label's name, and the model's. */
const LONGEST_NAME = 50;

/** What a project without labels is offered: the kinds nearly every team tells apart. */
const STARTERS = [
  ["issue.labels.starter.bug", "#ef4444"],
  ["issue.labels.starter.feature", "#8b5cf6"],
  ["issue.labels.starter.improvement", "#3b82f6"],
] as const;

export const starterLabels = () =>
  STARTERS.map(([name, color]) =>
    Project.actions.createLabel({
      id: newId(),
      name: t(name),
      color,
      at: at(),
    }),
  );

export const LabelDot = (props: { color: string }) => (
  <span
    aria-hidden
    className="iy-label-dot size-1.5 shrink-0 rounded-full"
    style={{ backgroundColor: props.color }}
  />
);

/** The project's labels under their groups, the ones without a group last (05 "Labels"). */
function labelItems(project: ProjectDocument | undefined): PickerItem[] {
  const { labels = [], labelGroups = [] } = project?.state.global ?? {};
  const itemOf = (label: Label, group: string): PickerItem => ({
    value: label.id,
    label: label.name,
    group,
    icon: <LabelDot color={label.color} />,
  });
  const loose = labels.filter(
    (label) => !labelGroups.some((group) => group.id === label.groupId),
  );
  const alone = loose.length === labels.length;
  return [
    ...labelGroups.flatMap((group) =>
      labels
        .filter((label) => label.groupId === group.id)
        .map((label) => itemOf(label, group.name)),
    ),
    ...loose.map((label) =>
      itemOf(label, alone ? "" : t("issue.labels.ungrouped")),
    ),
  ];
}

/**
 * Picks an issue's labels, and lets an admin make the one that is missing
 * without leaving the issue (05 "Labels").
 */
export function LabelPicker(props: {
  project: ProjectDocument | undefined;
  selected: readonly string[];
  disabled?: boolean;
  /** Admins make labels; everybody else is told whom to ask. */
  canCreate: boolean;
  onPick: (labelId: string) => void;
  trigger: ReactNode;
}) {
  const [, dispatch] = useDispatch(props.project);
  const labels = props.project?.state.global.labels ?? [];
  const run = async (action: ProjectAction) => {
    try {
      await dispatchAsync(dispatch as Dispatch<ProjectAction>, action);
      return true;
    } catch (error) {
      toast.error(errorSentence(errorCodeOf(error as Error)));
      return false;
    }
  };
  const create = async (name: string) => {
    const id = newId();
    const made = await run(
      Project.actions.createLabel({
        id,
        name: name.slice(0, LONGEST_NAME).trim(),
        color: nextLabelColor(labels),
        at: at(),
      }),
    );
    if (made) props.onPick(id);
  };
  const addStarters = async () => {
    for (const action of starterLabels()) if (!(await run(action))) return;
  };
  return (
    <Picker
      label={t("issue.property.labels")}
      multiple
      items={labelItems(props.project)}
      selected={props.selected}
      disabled={props.disabled}
      onPick={props.onPick}
      create={
        props.canCreate
          ? {
              label: (name) => t("issue.labels.create", { name }),
              onCreate: (name) => void create(name),
            }
          : undefined
      }
      onEmpty={() =>
        labels.length > 0 ? (
          t(props.canCreate ? "issue.picker.empty" : "issue.labels.askAdmin")
        ) : props.canCreate ? (
          <span className="flex flex-col items-center gap-2 px-3">
            {t("issue.labels.first")}
            <Button
              variant="outline"
              size="sm"
              onClick={() => void addStarters()}
            >
              {t("issue.labels.starters")}
            </Button>
          </span>
        ) : (
          t("issue.labels.noneAskAdmin")
        )
      }
      trigger={props.trigger}
    />
  );
}
