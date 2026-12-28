import { isBrowserDrive, isEmbedded } from "../../lib/mount.js";
import {
  Copy,
  Info,
  MoreHorizontal,
  TriangleAlert,
  UserMinus,
} from "lucide-react";
import { useState } from "react";
import {
  isAddressHandle,
  memberLabel,
  shortAddress,
} from "../../../document-models/shared/handles.js";
import { PersonPicture } from "../../components/person-picture.js";
import { Button } from "../../components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import type { IndexApi, IndexRole } from "../../lib/index-api.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import {
  atLeast,
  isLastOwner,
  type MemberProfile,
  type Role,
  type WorkspaceDocument,
} from "../../lib/workspace.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { t, type MessageKey } from "../../strings/index.js";
import { AddMembers, MayNotAdd } from "./add-members.js";
import { SettingsGroup, SettingsPage, useSaveState } from "./layout.js";
import { useAdvisoryRoles } from "./use-trusted-team.js";

const ROLE_LABEL: Record<Role, MessageKey> = {
  owner: "role.owner",
  admin: "role.admin",
  member: "role.member",
  guest: "role.guest",
};

const ASSIGNABLE: Role[] = ["owner", "admin", "member", "guest"];
const toIndexRole = (role: Role) => role.toUpperCase() as IndexRole;

const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/;

/** Whether a desktop owns the workspace: its owner's URL is on loopback, or unset. */
export const desktopOwned = (workspace: WorkspaceDocument) => {
  const url = workspace.state.global.switchboard.url;
  return !url || LOOPBACK.test(url);
};

export function WorkspaceMembersRoute() {
  const { workspace, roleFor, role, me, added } = useWorkspace();
  const api = useIndexApi();
  return (
    <WorkspaceMembers
      workspace={workspace}
      roleFor={roleFor}
      role={role}
      me={me}
      api={api}
      advisory={useAdvisoryRoles(api)}
      added={added}
      byAddress={isEmbedded() && !isBrowserDrive()}
      link={`${window.location.origin}${window.location.pathname}`}
    />
  );
}

/** Whom the list means: a member by their profile, or an address that has none yet. */
type Person = { address: string; name: string; added?: boolean };

/**
 * Workspace → Members (12 §5.9): each member's role, a role control and
 * Remove for admins, and the advisory banner in trusted-team mode. Guest is
 * not offered there, and only an owner changes an owner. Where the workspace
 * is a drive on a server, owners and admins add people by wallet address,
 * and whoever was added and hasn't come yet has a list of their own.
 */
export function WorkspaceMembers(props: {
  workspace: WorkspaceDocument;
  roleFor: (address: string) => Role | null;
  /** The caller's role; omitted, the list is read-only. */
  role?: Role | null;
  me?: string;
  api?: IndexApi;
  /** Nothing enforces the roles, so there are no guests. */
  advisory?: boolean;
  /** The addresses that hold a role and haven't opened the workspace yet. */
  added?: readonly string[];
  /** People are added here by wallet address: the workspace is a drive on a server. */
  byAddress?: boolean;
  /** The address people open the workspace at. */
  link?: string;
}) {
  const members = props.workspace.state.global.members;
  const added = props.added ?? [];
  // An owner who hasn't come yet is an owner all the same.
  const everyone = [...members, ...added.map((address) => ({ address }))];
  const { save, state } = useSaveState();
  const [removing, setRemoving] = useState<Person>();
  const staff = atLeast(props.role ?? null, "admin");
  const canManage = staff && !!props.api;
  const offered = ASSIGNABLE.filter(
    (role) =>
      (role !== "guest" || !props.advisory) &&
      (role !== "owner" || props.role === "owner"),
  );
  const workspaceId = props.workspace.header.id;
  const lockOf = (address: string, role: Role | null) => {
    const lastOwner = isLastOwner(everyone, props.roleFor, address);
    return {
      locked: lastOwner || (role === "owner" && props.role !== "owner"),
      reason: lastOwner ? t("members.lastOwner") : t("members.ownerOnly"),
    };
  };
  const setRole = (address: string, next: Role) =>
    void save(() =>
      props.api!.setRole({ workspaceId, address, role: toIndexRole(next) }),
    );
  const nameOf = (address: string) => {
    const member = members.find(
      (each) => each.address.toLowerCase() === address.toLowerCase(),
    );
    return member ? memberLabel(member) : shortAddress(address);
  };
  return (
    <SettingsPage
      scope="workspace"
      title={t("settings.members")}
      description={t("settings.workspace.members.description")}
      save={state}
    >
      {props.advisory && (
        <p
          role="note"
          className="flex items-center gap-2 rounded-md bg-muted px-4 py-2 text-xs"
        >
          <TriangleAlert
            aria-hidden
            className="size-3.5 text-muted-foreground"
          />
          {t("members.trustedBanner")}
        </p>
      )}
      {!props.byAddress && (isEmbedded() || desktopOwned(props.workspace)) && (
        <p className="flex min-h-9 items-center gap-2 rounded-md bg-muted px-4 py-2 text-xs">
          <Info
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          {t(
            isEmbedded()
              ? "embedded.members.browser"
              : "settings.workspace.members.moveToInvite",
          )}
        </p>
      )}
      {props.byAddress && canManage && (
        <AddMembers
          api={props.api!}
          workspaceId={workspaceId}
          roles={offered}
          nameOf={nameOf}
          link={props.link}
        />
      )}
      {props.byAddress && !staff && (
        <MayNotAdd
          role={props.role ?? null}
          ask={members
            .filter((member) => atLeast(props.roleFor(member.address), "admin"))
            .map(memberLabel)}
        />
      )}
      {added.length > 0 && (
        <SettingsGroup
          title={t("members.added.title", { count: added.length })}
          description={t("members.added.description")}
        >
          <ul className="flex flex-col">
            {added.map((address) => {
              const role = props.roleFor(address);
              const { locked, reason } = lockOf(address, role);
              return (
                <AddedRow
                  key={address}
                  address={address}
                  role={role}
                  canManage={canManage}
                  roles={canManage && role ? offered : undefined}
                  locked={locked}
                  lockedReason={reason}
                  onRole={(next) => setRole(address, next)}
                  onRemove={
                    canManage && role && !locked
                      ? () =>
                          setRemoving({
                            address,
                            name: shortAddress(address),
                            added: true,
                          })
                      : undefined
                  }
                />
              );
            })}
          </ul>
        </SettingsGroup>
      )}
      <SettingsGroup
        title={t("settings.workspace.members.count", { count: members.length })}
      >
        <ul className="flex flex-col">
          {members.map((member) => {
            const role = props.roleFor(member.address);
            const { locked, reason } = lockOf(member.address, role);
            return (
              <MemberRow
                key={member.address}
                member={member}
                role={role}
                canManage={canManage}
                roles={canManage && role ? offered : undefined}
                locked={locked}
                lockedReason={reason}
                onRole={(next) => setRole(member.address, next)}
                onRemove={
                  canManage && role && !locked
                    ? () =>
                        setRemoving({
                          address: member.address,
                          name: memberLabel(member),
                        })
                    : undefined
                }
              />
            );
          })}
        </ul>
      </SettingsGroup>
      {removing && props.api && (
        <RemoveMemberDialog
          api={props.api}
          workspaceId={workspaceId}
          person={removing}
          onClose={() => setRemoving(undefined)}
        />
      )}
    </SettingsPage>
  );
}

const unnamed = (member: MemberProfile) =>
  !member.displayName && isAddressHandle(member.handle, member.address);

function MemberRow(props: RowControls & { member: MemberProfile }) {
  const { member } = props;
  const name = memberLabel(member);
  return (
    <li className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-accent">
      <PersonPicture seed={member.address} size={24} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm">{name}</span>
          {unnamed(member) && (
            <span
              title={t("members.noName.title")}
              className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
            >
              {t("members.noName")}
            </span>
          )}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {`@${member.handle}`}
          {member.githubLogin ? ` · ${member.githubLogin}` : ""}
        </span>
      </span>
      <RoleControl {...props} name={name} />
      {props.canManage && (
        <MoreMenu
          name={name}
          address={member.address}
          onRemove={props.onRemove}
        />
      )}
    </li>
  );
}

type RowControls = {
  role: Role | null;
  canManage: boolean;
  /** The roles the caller may give; omitted, the role is only shown. */
  roles?: Role[];
  locked: boolean;
  /** Why the role can't change, shown on the locked control. */
  lockedReason: string;
  onRole: (role: Role) => void;
  onRemove?: () => void;
};

/** The role of a row: a control for whoever may change it, else its name. */
function RoleControl(props: RowControls & { name: string }) {
  const { role } = props;
  if (!props.roles || !role)
    return (
      <span className="rounded-sm bg-muted px-1.5 py-0.5 text-xs">
        {role ? t(ROLE_LABEL[role]) : t("role.former")}
      </span>
    );
  return (
    <select
      aria-label={t("members.roleOf", { name: props.name })}
      title={props.locked ? props.lockedReason : undefined}
      disabled={props.locked}
      value={role}
      onChange={(event) => props.onRole(event.target.value as Role)}
      className="h-7 rounded-sm border bg-background px-1.5 text-xs disabled:opacity-50"
    >
      {ASSIGNABLE.filter(
        (option) =>
          option === role || (!props.locked && props.roles!.includes(option)),
      ).map((option) => (
        <option key={option} value={option}>
          {t(ROLE_LABEL[option])}
        </option>
      ))}
    </select>
  );
}

function MoreMenu(props: {
  name: string;
  address: string;
  onRemove?: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          aria-label={t("members.more", { name: props.name })}
        >
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuItem
          onSelect={() => void navigator.clipboard.writeText(props.address)}
        >
          <Copy aria-hidden />
          {t("members.copyAddress")}
        </DropdownMenuItem>
        {props.onRemove && (
          <DropdownMenuItem variant="destructive" onSelect={props.onRemove}>
            <UserMinus aria-hidden />
            {t("members.removeFromWorkspace")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Somebody who was added by address and hasn't opened the workspace: their address stands for them. */
function AddedRow(props: RowControls & { address: string }) {
  const name = shortAddress(props.address);
  return (
    <li className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-accent">
      <PersonPicture seed={props.address} size={24} />
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <span title={props.address} className="truncate font-mono text-sm">
          {name}
        </span>
        <span
          title={t("members.added.badge.title")}
          className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
        >
          {t("members.added.badge")}
        </span>
      </span>
      <RoleControl {...props} name={name} />
      {props.canManage && (
        <MoreMenu
          name={name}
          address={props.address}
          onRemove={props.onRemove}
        />
      )}
    </li>
  );
}

function RemoveMemberDialog(props: {
  api: IndexApi;
  workspaceId: string;
  person: Person;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const { name } = props.person;
  async function remove() {
    setBusy(true);
    setFailed(undefined);
    try {
      await props.api.removeMember({
        workspaceId: props.workspaceId,
        address: props.person.address,
      });
      props.onClose();
    } catch (error) {
      setFailed(
        errorCodeOf(
          error as { message?: string; code?: string; kind?: string },
        ),
      );
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t("members.remove.title", { name })}</DialogTitle>
          <DialogDescription>
            {t(
              props.person.added
                ? "members.added.remove.description"
                : "members.remove.description",
              { name },
            )}
          </DialogDescription>
        </DialogHeader>
        {failed && (
          <p role="alert" className="text-xs text-destructive-text">
            {errorSentence(failed)}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => void remove()}
          >
            {busy
              ? t("members.remove.working")
              : t(
                  props.person.added
                    ? "members.added.remove.confirm"
                    : "members.remove.confirm",
                )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
