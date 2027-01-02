import { Issue } from "document-models/issue";
import { ChevronDown, FolderPlus, X } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { Switch } from "../../components/ui/switch.js";
import { MOBILE_BREAKPOINT } from "../../hooks/use-mobile.js";
import { at, newId } from "../../lib/dispatch.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import type { Priority } from "../../lib/index-api.js";
import { defaultStatus } from "../../lib/statuses.js";
import { cn } from "../../lib/utils.js";
import type {
  ProjectDocument,
  Role,
  IssueAction,
  IssueDocument,
  WorkspaceDocument,
} from "../../lib/workspace.js";
import { atLeast, issueKey } from "../../lib/workspace.js";
import { useLinkInitiativeProject } from "../initiatives/new-issue-pill.js";
import { useCreateProject } from "../project/create-project-host.js";
import { t } from "../../strings/index.js";
import type { AttachmentService } from "./attach.js";
import { AttachmentBox } from "./attachment-box.js";
import { takesFiles } from "./file-drop.js";
import { useNewIssueFiles } from "./new-issue-files.js";
import { NewIssueProperties, PropertyPill } from "./new-issue-properties.js";
import { useIsNarrow } from "../views/hooks.js";
import { Picker } from "./picker.js";
import { FieldLabel } from "./sections.js";
import { SimilarHint } from "./similar-hint.js";
import { keyAtTop, smallestKey } from "./sort-keys.js";
import type { IssueWriter } from "./writer.js";

export type NewIssuePrefill = {
  projectId?: string;
  parentId?: string;
  relatedTo?: string;
  title?: string;
  description?: string;
  statusId?: string;
  priority?: Priority;
  /** Addresses; the view's filters and the clicked group give these. */
  assignees?: string[];
  labelIds?: string[];
  /** Cycle and initiative the new issue starts in, from a cycle or an initiative page. */
  cycleId?: string;
  initiativeId?: string;
  /** From a calendar day's `+`. */
  startDate?: string;
  dueDate?: string;
  fromLink?: boolean;
};

export type Draft = {
  projectId: string;
  title: string;
  description: string;
  statusId: string;
  priority: Priority;
  assignees: string[];
  labelIds: string[];
  estimate: number | null;
  startDate: string | null;
  dueDate: string | null;
  parentId: string | null;
  cycleId: string | null;
  initiativeId: string | null;
  files: string[];
};

const draftKey = (workspaceId: string) => `issueyard:new-issue:${workspaceId}`;
const readDraft = (workspaceId: string): Partial<Draft> | undefined => {
  try {
    const text = localStorage.getItem(draftKey(workspaceId));
    return text ? (JSON.parse(text) as Partial<Draft>) : undefined;
  } catch {
    return undefined;
  }
};
const writeDraft = (workspaceId: string, draft: Draft | null) => {
  try {
    if (draft)
      localStorage.setItem(draftKey(workspaceId), JSON.stringify(draft));
    else localStorage.removeItem(draftKey(workspaceId));
  } catch {
    // Without storage the draft lasts as long as the dialog.
  }
};

/** The properties that count as a draft once they aren't as the dialog gave them. */
const SETTABLE = [
  "priority",
  "assignees",
  "labelIds",
  "estimate",
  "startDate",
  "dueDate",
  "parentId",
  "cycleId",
  "initiativeId",
] as const;

export type CreatedIssue = { id: string; projectId: string };

/**
 * The new-issue dialog (05 "New-issue dialog", "Prefill", "What creation
 * dispatches"). With no open project it shows the first-project empty
 * state instead of the draft. Enter in the title creates, ⌘Enter creates
 * from anywhere, Escape closes and keeps the draft with its files. Files
 * go up while someone writes, and the issue is created once they are up
 * (new-issue-files.ts). On a phone it fills the screen, with Create at the
 * top, above the keyboard.
 */
export function NewIssueDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  prefill: NewIssuePrefill;
  workspace: WorkspaceDocument;
  projects: ProjectDocument[];
  issues: IssueDocument[];
  driveId: string;
  folders: Map<string, { root?: string; issues?: string }>;
  me: string | undefined;
  role: Role | null;
  writer: IssueWriter | undefined;
  service: AttachmentService;
  onCreated: (created: CreatedIssue) => void;
  /** Leaves the dialog for an issue; the draft stays. */
  onOpenIssue?: (key: string) => void;
}) {
  const workspaceId = props.workspace.header.id;
  const open = props.projects.filter((p) => !p.state.global.archivedAt);
  const initial = (saved?: Partial<Draft>): Draft => {
    const projectId =
      props.prefill.projectId ??
      saved?.projectId ??
      props.workspace.state.global.settings.defaultProjectId ??
      open[0]?.header.id ??
      "";
    const project = props.projects.find((p) => p.header.id === projectId);
    const unstarted = project
      ? defaultStatus(project.state.global.statuses, "UNSTARTED")
      : undefined;
    const parent = props.issues.find(
      (x) => x.header.id === props.prefill.parentId,
    );
    return {
      projectId,
      title: (props.prefill.title ?? saved?.title ?? "").slice(0, 500),
      description: (
        props.prefill.description ??
        saved?.description ??
        ""
      ).slice(0, 20_000),
      statusId:
        props.prefill.statusId ??
        (saved?.projectId === projectId ? saved.statusId : undefined) ??
        unstarted?.id ??
        "",
      priority: props.prefill.priority ?? saved?.priority ?? "NONE",
      assignees: props.prefill.assignees ?? saved?.assignees ?? [],
      labelIds:
        props.prefill.labelIds ??
        (saved?.projectId === projectId ? (saved.labelIds ?? []) : []),
      estimate: saved?.estimate ?? null,
      startDate:
        props.prefill.startDate ??
        (props.prefill.dueDate ? null : saved?.startDate) ??
        null,
      dueDate:
        props.prefill.dueDate ??
        (props.prefill.startDate ? null : saved?.dueDate) ??
        null,
      parentId: parent?.header.id ?? null,
      cycleId: props.prefill.cycleId ?? parent?.state.global.cycleId ?? null,
      initiativeId:
        props.prefill.initiativeId ?? parent?.state.global.initiativeId ?? null,
      files: [],
    };
  };
  const [draft, setDraftState] = useState<Draft>(() =>
    initial(props.prefill.fromLink ? undefined : readDraft(workspaceId)),
  );
  const [relatedTo, setRelatedTo] = useState(props.prefill.relatedTo);
  const files = useNewIssueFiles({
    workspaceId,
    isFromLink: props.prefill.fromLink ?? false,
    service: props.service,
    onReady: () => void create(),
  });
  const [lostFiles, setLostFiles] = useState(() =>
    props.prefill.fromLink
      ? []
      : (readDraft(workspaceId)?.files ?? []).filter(
          (name) => !files.names.includes(name),
        ),
  );
  const [createMore, setCreateMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // Known at the first draw, so it isn't drawn for a computer first.
  const isPhone = useIsNarrow(MOBILE_BREAKPOINT);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const ids = useId();
  const titleInput = useRef<HTMLInputElement>(null);
  const createProject = useCreateProject();
  const linkInitiative = useLinkInitiativeProject();
  const project = props.projects.find((p) => p.header.id === draft.projectId);
  const p = project?.state.global;
  // "Publish to owner/repo" (05, 08 "Publishing native issues"): on by the
  // default repository's `publishNewIssues`, off for a prefilled link (14 §7).
  const publishTo = p?.repositories.find(
    (repository) => repository.isDefault && repository.syncMode === "TWO_WAY",
  );
  const [publishChoice, setPublish] = useState<boolean>();
  const publish =
    !!publishTo &&
    (publishChoice ?? (publishTo.publishNewIssues && !props.prefill.fromLink));
  // The dialog can open before its project has synced: a project created a
  // moment ago, or the first one of a workspace. When the draft's project
  // isn't here yet, it takes the first wanted project that arrives, and a
  // project that arrives without a status picked gets its default one.
  const settled = !!project && draft.statusId !== "";
  // Adjusted during render, as React does for state that follows props: the
  // update re-renders before paint and stops once the draft has settled.
  if (!settled) {
    const wanted = [
      props.prefill.projectId,
      draft.projectId,
      props.workspace.state.global.settings.defaultProjectId,
      open[0]?.header.id,
    ];
    const arrived = wanted
      .map((id) => open.find((pp) => pp.header.id === id))
      .find((pp) => pp !== undefined);
    const statusId = arrived
      ? (defaultStatus(arrived.state.global.statuses, "UNSTARTED")?.id ?? "")
      : "";
    if (
      arrived &&
      (draft.projectId !== arrived.header.id || statusId !== draft.statusId)
    )
      setDraftState((d) => ({ ...d, projectId: arrived.header.id, statusId }));
  }
  const setDraft = (
    change: Partial<Draft> | ((draft: Draft) => Partial<Draft>),
  ) =>
    setDraftState((d) => {
      const next = {
        ...d,
        ...(typeof change === "function" ? change(d) : change),
      };
      writeDraft(workspaceId, {
        ...next,
        files: files.names,
      });
      return next;
    });

  // Reads the draft at the moment of the change: a label made here is picked
  // after its save.
  const toggleLabel = (labelId: string) =>
    setDraft((d) => ({
      labelIds: d.labelIds.includes(labelId)
        ? d.labelIds.filter((id) => id !== labelId)
        : [...d.labelIds, labelId],
    }));

  // The names of the files are part of the saved draft.
  const names = files.names.join("\n");
  const saveNames = useEffectEvent(() => {
    if (names || readDraft(workspaceId)) setDraft({});
  });
  const savedNames = useRef(names);
  useEffect(() => {
    if (savedNames.current === names) return;
    savedNames.current = names;
    saveNames();
  }, [names]);

  const blank: Draft = {
    ...initial(),
    title: "",
    description: "",
    assignees: [],
    labelIds: [],
    estimate: null,
    startDate: null,
    dueDate: null,
  };
  const discard = () => {
    files.clear();
    setLostFiles([]);
    writeDraft(workspaceId, null);
    setDraftState(blank);
    // The button that had the focus goes away.
    titleInput.current?.focus();
  };
  // Another project brings its own default status, which nobody set.
  const blankStatusId =
    draft.projectId === blank.projectId
      ? blank.statusId
      : (defaultStatus(p?.statuses ?? [], "UNSTARTED")?.id ?? "");
  const given: Partial<Draft> = props.prefill;
  const hasDraft =
    !!draft.title ||
    !!draft.description ||
    files.names.length > 0 ||
    lostFiles.length > 0 ||
    draft.statusId !== blankStatusId ||
    SETTABLE.some(
      (field) =>
        String(draft[field]) !== String(blank[field]) &&
        String(draft[field]) !== String(given[field]),
    );

  const canCreate = !!draft.title.trim() && !!p && !!props.writer && !busy;
  const submit = () => canCreate && files.wait.submit();
  const create = async () => {
    const title = draft.title.trim();
    if (!title || !p || !project || !props.writer || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const id = await props.writer.newIssueId();
      const now = at();
      const sortKey = keyAtTop(
        smallestKey(
          props.issues
            .filter(
              (x) =>
                x.state.global.projectId === project.header.id &&
                x.state.global.statusId === draft.statusId,
            )
            .map((x) => x.state.global.sortKey),
        ),
      );
      const actions: IssueAction[] = [
        Issue.actions.initIssue({
          projectId: project.header.id,
          title,
          description: draft.description,
          revisionId: newId(),
          statusId: draft.statusId,
          sortKey,
          priority: draft.priority,
          source: "NATIVE",
          assignees: draft.assignees.map((address) => ({ address })),
          labelIds: draft.labelIds,
          estimate: p.features.estimates ? draft.estimate : null,
          startDate: draft.startDate,
          dueDate: draft.dueDate,
          parentId: draft.parentId,
          cycleId: draft.cycleId,
          initiativeId: draft.initiativeId,
          at: now,
        }),
        ...files.attached.map((file) =>
          Issue.actions.addAttachment({ id: newId(), ...file, at: now }),
        ),
        ...(relatedTo
          ? [
              Issue.actions.addRelation({
                id: newId(),
                kind: "RELATES",
                targetIssueId: relatedTo,
                at: now,
              }),
            ]
          : []),
        ...(publish && publishTo
          ? [
              Issue.actions.requestPublish({
                repositoryId: publishTo.id,
                at: now,
              }),
            ]
          : []),
      ];
      await props.writer.createIssue({
        id,
        driveId: props.driveId,
        folderId: props.folders.get(project.header.id)?.issues,
        name: title,
        workspace: props.workspace.state.global,
        actions,
      });
      // The final project joins the initiative only now, so a cancelled dialog leaves no link (09).
      if (draft.initiativeId && p.features.initiatives)
        await linkInitiative(draft.initiativeId, project.header.id);
      props.onCreated({ id, projectId: project.header.id });
      files.clear();
      if (createMore) {
        setDraft({ title: "", description: "" });
        setRelatedTo(props.prefill.relatedTo);
        titleInput.current?.focus();
      } else {
        writeDraft(workspaceId, null);
        props.onOpenChange(false);
      }
    } catch (failure) {
      setError(errorCodeOf(failure as Error));
    } finally {
      setBusy(false);
    }
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
    }
  };
  const projectKey = p?.key ?? "";
  const keyOfLocal = (x: IssueDocument) =>
    issueKey(projectKey, x.state.global.number, x.header.id);
  const origin = props.prefill.parentId
    ? t("issue.new.subIssueOf", {
        key: keyOfLocal(
          props.issues.find((x) => x.header.id === props.prefill.parentId)!,
        ),
      })
    : relatedTo
      ? t("issue.new.relatedTo", {
          key: (() => {
            const related = props.issues.find((x) => x.header.id === relatedTo);
            const rp = props.projects.find(
              (pp) => pp.header.id === related?.state.global.projectId,
            );
            return related
              ? issueKey(
                  rp?.state.global.key,
                  related.state.global.number,
                  related.header.id,
                )
              : "";
          })(),
        })
      : undefined;
  const canCreateProject = atLeast(props.role, "admin");

  if (open.length === 0) {
    return (
      <Dialog open={props.open} onOpenChange={props.onOpenChange}>
        <DialogContent className="sm:max-w-[640px]">
          <div className="flex min-h-64 flex-col items-center justify-center gap-1 p-8 text-center">
            <FolderPlus
              aria-hidden
              className="mb-2 size-8 text-muted-foreground"
            />
            <DialogTitle className="text-sm font-medium">
              {t("project.first.title")}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {t("issue.new.needsProject")}
            </DialogDescription>
            {canCreateProject ? (
              <Button
                size="sm"
                className="mt-4"
                onClick={() =>
                  createProject({ workspaceId: props.workspace.header.id })
                }
              >
                {t("project.first.action")}
              </Button>
            ) : (
              <p className="mt-4 text-xs text-muted-foreground">
                {t("issue.new.askAdmin")}
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  const projectPicker = (
    <Picker
      label={t("issue.new.project")}
      items={open.map((pp) => ({
        value: pp.header.id,
        label: `${pp.state.global.key} ${pp.state.global.name}`,
      }))}
      selected={[draft.projectId]}
      onPick={(projectId) => {
        const next = props.projects.find((pp) => pp.header.id === projectId);
        setDraft({
          projectId,
          statusId: next
            ? (defaultStatus(next.state.global.statuses, "UNSTARTED")?.id ?? "")
            : "",
          labelIds: [],
          parentId: null,
          cycleId: null,
        });
      }}
      trigger={
        <PropertyPill
          name={t("issue.new.project")}
          before={<span className="font-mono">{projectKey}</span>}
          value={p?.name}
        >
          <ChevronDown
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        </PropertyPill>
      }
    />
  );
  const createButton = (
    <Button
      className="max-md:h-10"
      disabled={!canCreate || files.wait.isWaiting}
      onClick={submit}
    >
      {files.wait.isWaiting
        ? t("uploads.wait.button", { count: files.wait.waitingFor })
        : t("issue.new.create")}
    </Button>
  );
  const messages = (
    <>
      {error && (
        <p role="alert" className="text-xs text-destructive-text">
          {errorSentence(error)}
        </p>
      )}
      {files.wait.why && (
        <p
          role="status"
          className={cn(
            "text-xs",
            files.wait.isWaiting
              ? "text-muted-foreground"
              : "text-destructive-text",
          )}
        >
          {files.wait.why}
        </p>
      )}
    </>
  );

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        showCloseButton={!isPhone}
        className="flex max-h-[calc(100dvh-2rem)] max-w-none flex-col gap-0 p-0 max-md:top-0 max-md:left-0 max-md:h-dvh max-md:max-h-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none max-md:border-0 sm:max-w-none md:max-w-[640px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          titleInput.current?.focus();
        }}
        onKeyDown={onKey}
        {...takesFiles(files.add)}
      >
        {isPhone && (
          <div className="iy-page-header flex shrink-0 flex-col gap-2 border-b px-2 pt-[max(8px,env(safe-area-inset-top))] pb-2">
            <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
              <DialogClose asChild>
                <Button
                  variant="ghost"
                  size="icon-lg"
                  aria-label={t("issue.close")}
                >
                  <X aria-hidden />
                </Button>
              </DialogClose>
              <div className="flex min-w-0 justify-center">{projectPicker}</div>
              {createButton}
            </div>
            {messages}
          </div>
        )}
        <div className="min-h-0 overflow-y-auto max-md:flex-1 max-md:scroll-pb-16">
          <div
            ref={setRoot}
            className="relative flex flex-col gap-4 p-6 max-md:min-h-full max-md:p-4 max-md:pb-0"
          >
            <DialogHeader
              className={cn(
                "flex-row items-center gap-2 text-start md:pe-6",
                !origin && !props.prefill.fromLink && "max-md:sr-only",
              )}
            >
              <DialogTitle className="shrink-0 text-sm max-md:sr-only">
                {t("issue.new.title")}
              </DialogTitle>
              {!isPhone && projectPicker}
              {origin && (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {origin}
                </span>
              )}
              {relatedTo && !props.prefill.relatedTo && (
                <button
                  type="button"
                  aria-label={t("issue.new.unrelate")}
                  title={t("issue.new.unrelate")}
                  className="text-muted-foreground hover:text-foreground max-md:grid max-md:size-10 max-md:place-items-center"
                  onClick={() => setRelatedTo(undefined)}
                >
                  <X aria-hidden className="size-3" />
                </button>
              )}
              {props.prefill.fromLink && (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {t("issue.new.fromLink")}
                </span>
              )}
              <DialogDescription className="sr-only">
                {t("issue.new.description")}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor={`${ids}-title`}>
                {t("issue.title")}
              </FieldLabel>
              <input
                ref={titleInput}
                id={`${ids}-title`}
                placeholder={t("issue.new.titlePlaceholder")}
                value={draft.title}
                maxLength={500}
                className="bg-transparent px-2 py-1 text-lg font-semibold rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 placeholder:text-muted-foreground"
                onChange={(e) => setDraft({ title: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                    e.preventDefault();
                    submit();
                  }
                }}
              />
            </div>
            {!relatedTo && !props.prefill.parentId ? (
              <SimilarHint
                title={draft.title}
                issues={props.issues}
                projects={props.projects}
                onOpen={(key) => {
                  props.onOpenChange(false);
                  props.onOpenIssue?.(key);
                }}
                onRelate={(issue) => {
                  setRelatedTo(issue.header.id);
                  titleInput.current?.focus();
                }}
              />
            ) : (
              <div className="h-6" />
            )}
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor={`${ids}-description`}>
                {t("issue.description.label")}
              </FieldLabel>
              <textarea
                id={`${ids}-description`}
                placeholder={t("issue.new.descriptionPlaceholder")}
                value={draft.description}
                maxLength={20_000}
                className="field-sizing-content min-h-20 resize-none bg-transparent p-2 text-sm rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 placeholder:text-muted-foreground"
                onChange={(e) => setDraft({ description: e.target.value })}
              />
            </div>
            <AttachmentBox
              documentId={files.draftId}
              onFiles={files.add}
              root={root}
              staysUp
            />
            {lostFiles.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {t("issue.new.lostFiles", { names: lostFiles.join(", ") })}
              </p>
            )}
            <NewIssueProperties
              draft={draft}
              project={project}
              issues={props.issues}
              members={props.workspace.state.global.members}
              me={props.me}
              canCreateLabels={atLeast(props.role, "admin")}
              keyOf={keyOfLocal}
              onChange={setDraft}
              onLabel={toggleLabel}
            />
            {!isPhone && messages}
            <DialogFooter className="flex-row items-center border-t pt-3 max-md:sticky max-md:bottom-0 max-md:z-10 max-md:-mx-4 max-md:mt-auto max-md:flex-wrap max-md:bg-background max-md:px-4 max-md:pt-2 max-md:pb-[max(8px,env(safe-area-inset-bottom))]">
              {hasDraft && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="max-md:h-10"
                  onClick={discard}
                >
                  {t("issue.new.discard")}
                </Button>
              )}
              <div className="ms-auto flex items-center gap-3 max-md:flex-wrap max-md:justify-end">
                {publishTo && (
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground max-md:min-h-10">
                    <Switch
                      checked={publish}
                      onCheckedChange={setPublish}
                      aria-label={t("issue.new.publish", {
                        repo: `${publishTo.owner}/${publishTo.name}`,
                      })}
                    />
                    {t("issue.new.publish", {
                      repo: `${publishTo.owner}/${publishTo.name}`,
                    })}
                  </label>
                )}
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground max-md:min-h-10">
                  <Switch
                    checked={createMore}
                    onCheckedChange={setCreateMore}
                    aria-label={t("issue.new.createMore")}
                  />
                  {t("issue.new.createMore")}
                </label>
                {!isPhone && createButton}
              </div>
            </DialogFooter>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
