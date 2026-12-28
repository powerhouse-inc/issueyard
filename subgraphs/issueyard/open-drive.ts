/**
 * `openDrive`: every drive is one workspace with any number of projects. The
 * drive app calls it when someone opens a drive. The first person who may
 * write to the drive becomes the workspace's owner; everyone else who may
 * write joins as a member, and where roles are enforced a reader as a guest. It adds documents to a drive the user made, so it
 * never changes the drive's protection and never deletes the drive.
 */
import { initializeAuth, type Action, type PHDocument } from "document-model";
import { Account } from "../../document-models/account/index.js";
import {
  displayNameOf,
  isAddressName,
} from "../../document-models/shared/display-name.js";
import type { RosterIds } from "../../document-models/shared/policy.js";
import { Workspace } from "../../document-models/workspace/index.js";
import { workspacePolicy } from "../../document-models/workspace/policy.js";
import { dropSlug, reserveSlug } from "../../processors/allocator/index.js";
import { drivePolicy, rosterPolicy } from "../../processors/shared/index.js";
import {
  accountInfo,
  addTo,
  adopt,
  draft,
  GROUP,
  indexed,
  memberIndexed,
  newMemberProfile,
  removeDocument,
  requireServer,
  RESERVED_SLUGS,
  roleOf,
  rolesEnforced,
  rosterActions,
  run,
  SLUG,
  trustedTeam,
  type AdminContext,
  type Role,
  type WorkspaceState,
} from "./admin.js";
import { DRIVE_ICON } from "./drive-icon.js";
import { fail, forbidden } from "./errors.js";
import { syncOwnedNow } from "./roster-sync.js";
import { nameMembers } from "./member-names.js";
import { serialized } from "./serialized.js";

const WORKSPACE = "issueyard/workspace";
const ROSTERS = ["owners", "admins", "members", "guests", "bots"] as const;
const NAME_MAX = 80;

export type OpenedDrive = {
  workspaceId: string;
  driveId: string;
  slug: string;
  role: Role | null;
};

type FoundWorkspace = { id: string; state: WorkspaceState | undefined };

/** The drive's workspace: the one in use, else one somebody added by hand and nobody set up. */
async function workspaceIn(
  context: AdminContext,
  driveId: string,
): Promise<FoundWorkspace | undefined> {
  let empty: FoundWorkspace | undefined;
  let cursor = "";
  for (;;) {
    const page = await context.botRead.drives.listNodes(driveId, undefined, {
      cursor,
      limit: 1000,
    });
    for (const node of page.results) {
      if ((node as { documentType?: string }).documentType !== WORKSPACE)
        continue;
      const document = await context.botRead.get(node.id);
      const state = (document.state as unknown as { global: WorkspaceState })
        .global;
      if (state.switchboard?.appKey) return { id: node.id, state };
      empty ??= { id: node.id, state: undefined };
    }
    if (!page.nextCursor) return empty;
    cursor = page.nextCursor;
  }
}

/** A slug from the drive's name that no other workspace here has. */
async function takeSlug(name: string, workspaceId: string): Promise<string> {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^[^a-z]+|-+$/g, "")
      .slice(0, 32)
      .replace(/-+$/, "") || "workspace";
  for (let n = 1; n < 100; n += 1) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!SLUG.test(slug) || RESERVED_SLUGS.has(slug)) continue;
    try {
      await reserveSlug(slug, workspaceId);
      return slug;
    } catch (error) {
      if ((error as { code?: string }).code !== "SLUG_TAKEN") throw error;
    }
  }
  return fail("SLUG_TAKEN", "Another workspace has this name.");
}

async function setUp(
  context: AdminContext,
  drive: PHDocument,
  found: FoundWorkspace | undefined,
  displayName: string | null,
): Promise<OpenedDrive> {
  const bot = await requireServer(context);
  // Without enforcement no document carries a policy (04 "Trusted-team mode").
  const enforced = !(await trustedTeam(context));
  const driveId = drive.header.id;
  const name =
    (drive.header.name || "Workspace").trim().slice(0, NAME_MAX).trim() ||
    "Workspace";
  const added: string[] = [];
  const add = async (document: PHDocument) => {
    const id = await addTo(context, driveId, document);
    added.push(id);
    return id;
  };
  let slug: string | undefined;
  let workspaceId = found?.id;
  try {
    const rosters = {} as Record<(typeof ROSTERS)[number], string>;
    for (const roster of ROSTERS)
      rosters[roster] = await add(
        await draft(context, GROUP, roster, rosterPolicy([bot])),
      );
    const roster = await rosterActions(context);
    await run(context, rosters.owners, [roster.add(context.caller)]);
    if (context.host.address)
      await run(context, rosters.bots, [roster.add(context.host.address)]);
    const policy = workspacePolicy(rosters, bot);
    // A document somebody added by hand has no policy yet, like the drive.
    const byHand = workspaceId !== undefined;
    workspaceId ??= await add(await draft(context, WORKSPACE, name, policy));
    if (enforced && byHand)
      await run(context, workspaceId, [initializeAuth(policy)]);
    slug = await takeSlug(name, workspaceId);
    const home = await accountInfo(context);
    const stamp = context.now().toISOString();
    await run(context, workspaceId, [
      Workspace.actions.initWorkspace({
        name,
        slug,
        switchboard: {
          address: context.host.address,
          appKey: context.host.key,
          url: context.url,
        },
        rosters: rosters,
        settings: { defaultProjectId: null, autoWatch: true },
        at: stamp,
      }),
      Workspace.actions.upsertMemberProfile({
        profile: await newMemberProfile(
          context,
          [],
          context.caller,
          home?.displayName ?? displayName,
        ),
        at: stamp,
      }),
    ]);
    // Roles say who is in, so the drive is closed to everyone else. The caller
    // is let in first: their Connect is syncing the drive right now, and a
    // sync that is refused once doesn't start again by itself (6.3.9).
    if (context.permissions && (await rolesEnforced(context))) {
      await context.permissions.grantPermission(
        driveId,
        context.caller,
        "ADMIN",
        bot,
      );
      await context.permissions.setDocumentProtection(driveId, true);
    }
    if (enforced) {
      // Last, so that a failure before it leaves the drive as it was.
      const drivePolicyNow = drivePolicy(rosters, bot);
      await adopt(context, workspaceId, policy);
      await run(context, driveId, [initializeAuth(drivePolicyNow)]);
      await adopt(context, driveId, drivePolicyNow);
    }
    if (home)
      await run(context, home.documentId, [
        Account.actions.addMembership({
          id: context.ids.id(),
          workspaceId,
          driveId,
          ownerUrl: context.url,
          slug,
          name,
          at: stamp,
        }),
      ]);
  } catch (error) {
    for (const id of added.reverse())
      await removeDocument(context, driveId, id).catch(() => undefined);
    if (slug && workspaceId) await dropSlug(slug, workspaceId);
    throw error;
  }
  await syncOwnedNow(context, workspaceId, driveId);
  await indexed(context, "workspaces", workspaceId);
  return { workspaceId, driveId, slug, role: "OWNER" };
}

/** Gives the drive our icon when it has none. The drive opens without it too. */
async function giveIcon(context: AdminContext, driveId: string) {
  try {
    const drive = await context.botRead.get(driveId);
    const { icon } =
      (drive.state as { global?: { icon?: string | null } }).global ?? {};
    if (icon?.trim()) return;
    const model = await context.botRead.getDocumentModelModule(
      drive.header.documentType,
    );
    const { setDriveIcon } = model.actions as Record<
      string,
      ((input: object) => Action) | undefined
    >;
    if (setDriveIcon)
      await run(context, driveId, [setDriveIcon({ icon: DRIVE_ICON })]);
  } catch (error) {
    console.warn(`Couldn't give drive ${driveId} its icon: ${String(error)}`);
  }
}

/**
 * The profile of someone a role roster holds and the workspace doesn't know
 * yet: they joined just now, or were added by address (`addMembers`) and
 * come for the first time.
 */
async function arrive(
  context: AdminContext,
  found: { id: string; state: WorkspaceState },
  displayName: string | null,
): Promise<void> {
  if (
    found.state.members.some(
      (member) => member.address.toLowerCase() === context.caller,
    )
  )
    return;
  await run(context, found.id, [
    Workspace.actions.upsertMemberProfile({
      profile: await newMemberProfile(
        context,
        found.state.members,
        context.caller,
        displayName,
      ),
      at: context.now().toISOString(),
    }),
  ]);
  await memberIndexed(context, found.id);
}

async function join(
  context: AdminContext,
  driveId: string,
  found: { id: string; state: WorkspaceState },
  role: "MEMBER" | "GUEST",
  displayName: string | null,
): Promise<void> {
  await requireServer(context);
  const roster = await rosterActions(context);
  await run(
    context,
    found.state.rosters[role === "MEMBER" ? "members" : "guests"],
    [roster.add(context.caller)],
  );
  await arrive(context, found, displayName);
  await syncOwnedNow(context, found.id, driveId);
}

/**
 * The caller's place in the workspace: the role they hold, with their profile
 * when they come for the first time, or the one they join with. It takes its
 * turn with `removeMember` and asks for the caller's access again then.
 * Somebody who opens the drive while they are being removed would otherwise
 * join again with the access they had a moment ago.
 */
function enter(
  context: AdminContext,
  driveId: string,
  workspaceId: string,
  mayWrite: () => Promise<boolean>,
  displayName: string | null,
): Promise<{ role: Role | null; state: WorkspaceState }> {
  return serialized(workspaceId, async () => {
    const canWrite = await mayWrite();
    const document = await context.botRead.get(workspaceId);
    const state = (document.state as unknown as { global: WorkspaceState })
      .global;
    const found = { id: workspaceId, state };
    const role = await roleOf(context, state);
    if (role) {
      // Someone who was added by address comes for the first time.
      await arrive(context, found, displayName);
      return { role, state };
    }
    // Where roles are enforced, someone who may only read the drive joins as
    // a guest. Without enforcement there are no guests, and they get no role.
    const joins = canWrite
      ? "MEMBER"
      : (await rolesEnforced(context))
        ? "GUEST"
        : null;
    if (joins) await join(context, driveId, found, joins, displayName);
    return { role: joins, state };
  });
}

/**
 * The drive's workspace, set up on the first visit. `mayWrite` throws when
 * the caller may not read the drive, and says whether they may write to it,
 * which setting it up and joining it need. A reader who isn't a member gets
 * the workspace with no role.
 */
export async function openDrive(
  caller: AdminContext,
  driveId: string,
  mayWrite: () => Promise<boolean>,
  /** The name the caller goes by, for a server that can't ask Renown. */
  name?: string | null,
): Promise<OpenedDrive> {
  const given = name ? displayNameOf(name) : null;
  // Connect calls somebody without a name at Renown by their short address.
  const displayName =
    given && !isAddressName(given, caller.caller) ? given : null;
  const context: AdminContext = {
    ...caller,
    clients: { ...caller.clients, read: caller.botRead },
  };
  return serialized(`open-drive:${driveId}`, async () => {
    const canWrite = await mayWrite();
    if (canWrite) await giveIcon(context, driveId);
    const found = await workspaceIn(context, driveId);
    if (!found?.state) {
      if (!canWrite) forbidden("MEMBER");
      return setUp(
        context,
        await context.botRead.get(driveId),
        found,
        displayName,
      );
    }
    const { id } = found;
    if (found.state.switchboard.appKey !== context.host.key)
      fail("NOT_OWNER", "Another Switchboard runs this workspace.");
    const { role, state } = await enter(
      context,
      driveId,
      id,
      mayWrite,
      displayName,
    );
    // Someone who joined before their name was known gets it now.
    const member = state.members.find(
      (each) => each.address.toLowerCase() === context.caller,
    );
    if (member && !member.displayName && displayName)
      await run(context, id, [
        Workspace.actions.upsertMemberProfile({
          profile: { ...member, displayName } as never,
          at: context.now().toISOString(),
        }),
      ]).catch((error: unknown) =>
        console.warn(`Couldn't name a member: ${String(error)}`),
      );
    // Nobody waits for Renown to open the drive.
    void nameMembers(context, id).catch((error: unknown) =>
      console.warn(`Couldn't ask for members' names: ${String(error)}`),
    );
    return { workspaceId: id, driveId, slug: state.slug, role };
  });
}
