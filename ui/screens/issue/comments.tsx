import { useUnposted } from "./github-line.js";
import { webhookOf } from "../../../document-models/shared/webhook-label.js";
import { Issue } from "document-models/issue";
import { Bot, Lock, MoreHorizontal, SmilePlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PersonPicture } from "../../components/person-picture.js";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import { Kbd, KbdGroup } from "../../components/ui/kbd.js";
import { Switch } from "../../components/ui/switch.js";
import { at, newId } from "../../lib/dispatch.js";
import { cn } from "../../lib/utils.js";
import type { IssueState } from "../../lib/workspace.js";
import { isMac } from "../../shell/shortcuts.js";
import { formatDate, formatRelative, t } from "../../strings/index.js";
import { Markdown, type MarkdownContext } from "./markdown.js";
import { useDraft, type Draft } from "./comment-draft.js";
import { CommentField, useCommentFiles } from "./comment-files.js";
import { useIssueFocus } from "./focus.js";
import { LongText } from "./long-text.js";
import {
  attachmentCandidates,
  useMentionCandidates,
} from "./mention-picker.js";
import { personName } from "./properties.js";
import type { useIssueEdit } from "./scope.js";
import { permissions, type IssueScope } from "./scope.js";

export const QUICK_REACTIONS = ["👍", "✅", "❤️", "🎉", "👀", "😄"];
const MORE_REACTIONS = [
  "🙏",
  "🚀",
  "🔥",
  "😕",
  "😢",
  "🤔",
  "👎",
  "💯",
  "🙌",
  "⭐",
];

type Comment = IssueState["comments"][number];
type Edit = ReturnType<typeof useIssueEdit>;

/** One grapheme that is an emoji (05: "Any single emoji"). */
export const isOneEmoji = (text: string) => {
  const segments = [
    ...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text),
  ];
  return segments.length === 1 && /\p{Extended_Pictographic}/u.test(text);
};

/** The author line of a comment: the member, or "Agent (for Member)". */
function authorName(scope: IssueScope, comment: Comment) {
  const agent = scope.workspace.state.global.agents.find(
    (a) => a.appKey === comment.author.appKey,
  );
  if (agent)
    return t("issue.agent.label", {
      agent: agent.label,
      person: personName(scope, agent.onBehalfOf),
    });
  const { switchboard, formerSwitchboards } = scope.workspace.state.global;
  const webhook = webhookOf(comment.author, [
    switchboard,
    ...formerSwitchboards,
  ]);
  if (webhook !== null) return t("issue.actor.webhook", { name: webhook });
  if (comment.author.githubLogin && !comment.author.address)
    return `@${comment.author.githubLogin}`;
  return (
    personName(scope, comment.author.address) ||
    comment.author.label ||
    t("issue.actor.system")
  );
}

/** A top-level comment with its replies (05 "Comments"), as the timeline shows it. */
export function CommentThread(props: {
  scope: IssueScope;
  edit: Edit;
  comment: Comment;
  context: MarkdownContext;
  now?: Date;
}) {
  const { scope, comment } = props;
  const replies = scope.issue.state.global.comments.filter(
    (c) => c.parentId === comment.id && !c.deletedAt,
  );
  if (comment.deletedAt && replies.length === 0) return null;
  return (
    <div id={`comment-${comment.id}`} className="flex flex-col gap-3">
      <CommentView {...props} />
      {replies.length > 0 && (
        <div className="ms-8 flex flex-col gap-3">
          {replies.map((reply) => (
            <CommentView key={reply.id} {...props} comment={reply} />
          ))}
        </div>
      )}
    </div>
  );
}

function CommentView(props: {
  scope: IssueScope;
  edit: Edit;
  comment: Comment;
  context: MarkdownContext;
  now?: Date;
}) {
  const { scope, edit, comment } = props;
  const [editing, setEditing] = useState(false);
  const [replying, setReplying] = useState(false);
  const [redacting, setRedacting] = useState(false);
  const change = useDraft("edit", comment.id);
  const reply = useDraft("reply", comment.id);
  const can = permissions(scope);
  const mine =
    scope.me !== undefined &&
    comment.author.address?.toLowerCase() === scope.me;
  const isAgent = scope.workspace.state.global.agents.some(
    (a) => a.appKey === comment.author.appKey,
  );
  const now = props.now ?? new Date();
  const gone = comment.deletedAt != null;
  const name = authorName(scope, comment);
  const unposted = useUnposted(comment.id) && !comment.internal && !gone;
  // Without an issue on GitHub every comment stays here: nothing to say.
  const keptOff = comment.internal && scope.issue.state.global.github != null;
  const focused = useIssueFocus()?.commentId === comment.id;
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focused) row.current?.scrollIntoView?.({ block: "center" });
  }, [focused]);
  return (
    <div
      ref={row}
      data-comment={comment.id}
      data-focused={focused || undefined}
      className={cn(
        "flex gap-2",
        focused && "rounded-md ring-2 ring-primary/40",
        keptOff && "-mx-2 rounded-md bg-muted px-2 py-1.5",
      )}
    >
      {isAgent ? (
        <span
          aria-hidden
          className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-sm bg-muted"
        >
          <Bot className="size-3.5" />
        </span>
      ) : (
        <PersonPicture
          seed={
            comment.author.address ?? `gh:${comment.author.githubLogin ?? name}`
          }
          size={24}
          className="mt-0.5"
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-medium">
            {gone ? t("issue.comment.deleted") : name}
          </span>
          {isAgent && comment.author.label && !gone ? (
            <span className="text-muted-foreground">
              {comment.author.label}
            </span>
          ) : null}
          <time
            className="text-muted-foreground"
            title={formatDate(comment.createdAt, now)}
            dateTime={comment.createdAt}
          >
            {formatRelative(comment.createdAt, now)}
          </time>
          {comment.editedAt && !gone && (
            <span
              className="text-muted-foreground"
              title={formatDate(comment.editedAt, now)}
            >
              {t("issue.comment.edited")}
            </span>
          )}
          {keptOff && (
            <span className="inline-flex items-center gap-1 rounded-sm bg-background px-1.5 py-0.5">
              <Lock aria-hidden className="size-2.5" />
              {t("issue.comment.keptOff")}
            </span>
          )}
          {!gone && (mine || can.admin) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="ms-auto size-6"
                  aria-label={t("issue.comment.menu")}
                >
                  <MoreHorizontal aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {mine && !comment.redactedAt && (
                  <DropdownMenuItem onSelect={() => setEditing(true)}>
                    {t("issue.comment.edit")}
                  </DropdownMenuItem>
                )}
                {mine && (
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() =>
                      void edit.edit(
                        Issue.actions.deleteComment({
                          id: comment.id,
                          at: at(),
                        }),
                        { undoable: false },
                      )
                    }
                  >
                    {t("issue.comment.delete")}
                  </DropdownMenuItem>
                )}
                {can.admin && !comment.redactedAt && (
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setRedacting(true)}
                  >
                    {t("issue.comment.redact")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {gone ? (
          <p className="text-sm text-muted-foreground">
            {t("issue.comment.deletedBody")}
          </p>
        ) : editing ? (
          <Composer
            issueId={scope.issue.header.id}
            draft={change}
            original={comment.body}
            submitLabel={t("common.save")}
            onClose={() => setEditing(false)}
            write={(body) =>
              edit.edit(
                Issue.actions.editComment({ id: comment.id, body, at: at() }),
                { undoable: false },
              )
            }
          />
        ) : comment.redactedAt ? (
          <p className="text-sm text-muted-foreground">
            {t("issue.comment.redacted")}
          </p>
        ) : (
          <LongText startsOpen={focused}>
            <Markdown text={comment.body} context={props.context} compact />
          </LongText>
        )}
        {change.text && !editing && mine && !gone && !comment.redactedAt && (
          <Unsent
            label={t("issue.comment.unsaved")}
            onContinue={() => setEditing(true)}
            onDiscard={() => change.keep("")}
          />
        )}
        {unposted && (
          <p role="status" className="text-xs text-muted-foreground">
            {t("issue.github.unposted")}
          </p>
        )}
        {!gone && (
          <Reactions
            scope={scope}
            edit={edit}
            comment={comment}
            onReply={can.comment ? () => setReplying(true) : undefined}
          />
        )}
        {replying && (
          <Composer
            issueId={scope.issue.header.id}
            draft={reply}
            submitLabel={t("issue.comment.reply")}
            onClose={() => setReplying(false)}
            write={(body) =>
              edit.edit(
                Issue.actions.addComment({
                  id: newId(),
                  body,
                  parentId: comment.parentId ?? comment.id,
                  internal: comment.internal,
                  at: at(),
                }),
                { undoable: false },
              )
            }
          />
        )}
        {reply.text && !replying && can.comment && (
          <Unsent
            label={t("issue.comment.unsent")}
            onContinue={() => setReplying(true)}
            onDiscard={() => reply.keep("")}
          />
        )}
      </div>
      <Dialog open={redacting} onOpenChange={setRedacting}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{t("issue.comment.redactTitle")}</DialogTitle>
            <DialogDescription>
              {t("issue.comment.redactBody")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRedacting(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setRedacting(false);
                void edit.edit(
                  Issue.actions.redactComment({ id: comment.id, at: at() }),
                  { undoable: false },
                );
              }}
            >
              {t("issue.comment.redact")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Reaction chips with counts and names; clicking your own removes it (05 "Comments"). */
function Reactions(props: {
  scope: IssueScope;
  edit: Edit;
  comment: Comment;
  onReply?: () => void;
}) {
  const { scope, edit, comment } = props;
  const me = scope.me;
  const byEmoji = new Map<string, string[]>();
  for (const r of comment.reactions)
    byEmoji.set(r.emoji, [
      ...(byEmoji.get(r.emoji) ?? []),
      r.address.toLowerCase(),
    ]);
  const toggle = (emoji: string) => {
    if (!me || !permissions(scope).comment) return;
    const mine = byEmoji.get(emoji)?.includes(me);
    void edit.edit(
      mine
        ? Issue.actions.removeReaction({ id: comment.id, emoji, at: at() })
        : Issue.actions.addReaction({ id: comment.id, emoji, at: at() }),
      { undoable: !mine },
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-1">
      {[...byEmoji].map(([emoji, people]) => (
        <button
          key={emoji}
          type="button"
          aria-pressed={me ? people.includes(me) : false}
          aria-label={t("issue.reaction.chip", {
            emoji,
            count: people.length,
          })}
          title={people.map((p) => personName(scope, p)).join(", ")}
          className={cn(
            "inline-flex h-6 items-center gap-1 rounded-sm px-1.5 text-xs tabular-nums",
            me && people.includes(me) ? "bg-secondary" : "bg-muted",
          )}
          onClick={() => toggle(emoji)}
        >
          {emoji}
          <span>{people.length}</span>
        </button>
      ))}
      {permissions(scope).comment && (
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-6"
              aria-label={t("issue.reaction.add")}
            >
              <SmilePlus aria-hidden />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="flex w-auto flex-wrap gap-1 p-2"
          >
            {[...QUICK_REACTIONS, ...MORE_REACTIONS].map((emoji) => (
              <button
                key={emoji}
                type="button"
                className="size-7 rounded-sm text-base hover:bg-accent"
                aria-label={t("issue.reaction.react", { emoji })}
                onClick={() => toggle(emoji)}
              >
                {emoji}
              </button>
            ))}
          </PopoverContent>
        </Popover>
      )}
      {props.onReply && (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 text-xs"
          onClick={props.onReply}
        >
          {t("issue.comment.reply")}
        </Button>
      )}
    </div>
  );
}

/** Says that a closed reply or edit still has its text. */
function Unsent(props: {
  label: string;
  onContinue: () => void;
  onDiscard: () => void;
}) {
  return (
    <div className="flex items-center gap-1 text-xs text-muted-foreground">
      <span className="me-1">{props.label}</span>
      <Button
        variant="ghost"
        size="sm"
        className="h-6 px-1.5 text-xs text-foreground max-md:h-11"
        onClick={props.onContinue}
      >
        {t("issue.comment.continue")}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-6 px-1.5 text-xs max-md:h-11"
        onClick={props.onDiscard}
      >
        {t("issue.comment.discard")}
      </Button>
    </div>
  );
}

/** The box of a reply or an edit: ⌘Enter sends. Closed, it keeps its text. */
function Composer(props: {
  issueId: string;
  draft: Draft;
  /** What an edit starts from; the same text again is no draft. */
  original?: string;
  submitLabel: string;
  write: (body: string) => Promise<void>;
  onClose: () => void;
}) {
  const { draft, original = "" } = props;
  const [body, setBody] = useState(draft.text || original);
  const candidates = useMentionCandidates();
  const files = useCommentFiles({
    issueId: props.issueId,
    value: body,
    onText: (text) => {
      setBody(text);
      draft.keep(text === original ? "" : text);
    },
  });
  const canSend = body.trim() !== "" && !files.isBusy;
  const send = () => {
    if (!canSend) return;
    void draft.send(body, () => props.write(body));
    props.onClose();
  };
  return (
    <div className="flex flex-col gap-2">
      <CommentField
        files={files}
        autoFocus
        candidates={candidates}
        className="min-h-16"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            send();
          }
          if (e.key === "Escape") props.onClose();
        }}
      />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={props.onClose}>
          {t("common.cancel")}
        </Button>
        <Button size="sm" disabled={!canSend} onClick={send}>
          {props.submitLabel}
        </Button>
      </div>
    </div>
  );
}

/** The composer under the timeline: an unsent draft per issue, and the Keep off GitHub switch. */
export function CommentComposer(props: { scope: IssueScope; edit: Edit }) {
  const { scope, edit } = props;
  const issueId = scope.issue.header.id;
  const [internal, setInternal] = useState(false);
  const candidates = [
    ...useMentionCandidates(scope.issue.state.global.projectId),
    ...attachmentCandidates(issueId, scope.issue.state.global.attachments),
  ];
  const { text: body, keep, send: sendDraft } = useDraft("comment", issueId);
  const files = useCommentFiles({ issueId, value: body, onText: keep });
  if (!permissions(scope).comment) return null;
  // Comments written before an issue is on GitHub never go there, so the
  // choice only means something once it is, or is on its way.
  const { github, publishRequest } = scope.issue.state.global;
  const goesToGitHub = github != null || publishRequest != null;
  const canSend = body.trim() !== "" && !files.isBusy;
  const send = () => {
    if (!canSend) return;
    void sendDraft(body, () =>
      edit.edit(
        Issue.actions.addComment({ id: newId(), body, internal, at: at() }),
        { undoable: false },
      ),
    );
  };
  return (
    <div className="flex flex-col gap-2">
      <CommentField
        files={files}
        candidates={candidates}
        className="min-h-20"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            send();
          }
        }}
      />
      <div className="flex items-center gap-2">
        {goesToGitHub && (
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Switch
              checked={internal}
              onCheckedChange={setInternal}
              aria-label={t("issue.comment.keepOff")}
            />
            <Lock aria-hidden className="size-3" />
            {t("issue.comment.keepOff")}
          </label>
        )}
        <span className="flex-1" />
        {canSend && (
          <KbdGroup aria-hidden className="max-md:hidden">
            <Kbd>{isMac() ? "⌘" : t("shortcuts.ctrl")}</Kbd>
            <Kbd>↵</Kbd>
          </KbdGroup>
        )}
        <Button size="sm" disabled={!canSend} onClick={send}>
          {t("issue.comment.send")}
        </Button>
      </div>
    </div>
  );
}
