/**
 * The M1 administrative mutations of 18, in the steps of 02 "Creating
 * workspaces and projects". Each checks the caller before it writes; writes
 * go through the request's write client, which signs as this Switchboard's
 * bot, and private tables through the allocator's functions.
 */
import type {
  DocumentPermissionService,
  RequestClients,
} from "@powerhousedao/reactor-api";
import type { IReactorClient } from "@powerhousedao/reactor";
import {
  creationActions,
  deriveDocumentId,
  generateId,
  setGrant,
  signaturePolicyOf,
  type Action,
  type GlobalStateOf,
  type PHDocument,
} from "document-model";
import { GraphQLError } from "graphql";
import { Account } from "../../document-models/account/index.js";
import { accountPolicy } from "../../document-models/account/policy.js";
import { Project } from "../../document-models/project/index.js";
import { projectPolicy } from "../../document-models/project/policy.js";
import { issueOperations } from "../../document-models/issue/policy.js";
import { Workspace } from "../../document-models/workspace/index.js";
import { workspacePolicy } from "../../document-models/workspace/policy.js";
import {
  dropSlug,
  releaseKey,
  reserveKey,
  reserveSlug,
} from "../../processors/allocator/index.js";
import {
  noteBehind,
  adoptionGrants,
  drivePolicy,
  rosterPolicy,
  type BotKeys,
  type Policy,
  type RosterIds,
} from "../../processors/shared/index.js";
import { displayNameOf } from "../../document-models/shared/display-name.js";
import {
  HANDLE,
  handleBase,
  namedMember,
  uniqueHandle,
} from "../../document-models/shared/handles.js";
import { isHexColor, isTileIcon } from "../../document-models/shared/rules.js";
import { fail, forbidden, notFound } from "./errors.js";
import type { IndexReader } from "./queries.js";
import type { lookupRenownProfile } from "./renown-read-model.js";
import {
  readRosterOperations,
  rosterMembers,
  syncOwnedNow,
  type RolesInTables,
} from "./roster-sync.js";
import { serialized } from "./serialized.js";

export const REACTOR_DRIVE = "powerhouse/reactor-drive";
export const GROUP = "powerhouse/reactor-group";
/** The drive app every workspace drive opens in (17 "Repository layout"). */
export const WORKSPACE_APP = "workspace-app";

export const RESERVED_SLUGS = new Set(
  "d settings invite onboarding file w api graphql mcp assets static fonts icons health login logout new admin".split(
    " ",
  ),
);
export const RESERVED_KEYS = new Set([
  "MY",
  "ALL",
  "INBOX",
  "ISSUE",
  "SETTINGS",
  "DASHBOARDS",
]);
export const SLUG = /^[a-z][a-z0-9-]{1,39}$/;
const KEY = /^[A-Z][A-Z0-9]{0,9}$/;

/** The trimmed name, or `DISPLAY_NAME_INVALID` when it breaks the display-name rule (03 "Account"). */
export function validDisplayName(displayName: string): string {
  return (
    displayNameOf(displayName) ??
    fail(
      "DISPLAY_NAME_INVALID",
      "A name has 1 to 60 characters and no control characters.",
    )
  );
}

/**
 * Where the mutations get the ids and times they write. Production uses
 * `randomIds`: random ids, and the reactor's own creation operations. The
 * seed generator (16 "Seed datasets") swaps in a source drawn from its seed,
 * inside its own Switchboard process, so the same seed writes the same
 * document ids and operations. No request can choose it.
 */
export type IdSource = {
  /** An id for an entry in a document's state. */
  id(): string;
  /** Gives a drafted document its creation time, nonce and the id they derive. */
  header(document: PHDocument): PHDocument;
  /** Gives an action the mutation dispatches its id and time. */
  action<A extends Action>(action: A): A;
  /**
   * True when creation operations must carry this source's ids and times,
   * so documents are created from actions built here rather than by the
   * reactor client, which draws its own.
   */
  readonly stampsCreation: boolean;
};

export const randomIds: IdSource = {
  id: () => generateId(),
  header: (document) => document,
  action: (action) => action,
  stampsCreation: false,
};

export type Role = "OWNER" | "ADMIN" | "MEMBER" | "GUEST";
export const RANK: Record<Role, number> = {
  GUEST: 0,
  MEMBER: 1,
  ADMIN: 2,
  OWNER: 3,
};

export type AdminContext = {
  caller: string;
  clients: RequestClients;
  /**
   * Reads as this Switchboard, for the rosters and the workspace document a
   * role check needs: the caller may not be admitted to the drive yet.
   */
  botRead: RequestClients["read"];
  permissions: DocumentPermissionService | undefined;
  index: IndexReader;
  /** This Switchboard's own key and the address it is signed in as. */
  host: { key: string; address: string | null };
  /** This Switchboard's URL, for `homeUrl` and `workspace.switchboard.url`. */
  url: string;
  /** `ISSUEYARD_ALLOWED_ACCOUNTS`, parsed; empty admits every account. */
  allowedAccounts: readonly string[];
  /** What Renown says about an address; left out where nothing can ask it. */
  lookupProfile?: typeof lookupRenownProfile;
  /** Set where the permission tables hold the roles (document-access.ts). */
  roles?: () => Promise<RolesInTables | undefined>;
  now: () => Date;
  ids: IdSource;
};

export const at = (context: AdminContext) => context.now().toISOString();

type Execute = {
  readable: Promise<{ job: { result?: { actions: Outcome[] } } }>;
};
type Outcome = {
  kind: string;
  code?: string;
  message?: string;
  reason?: string;
};

/** Dispatches as the bot and fails with the reducer error's own code (18 "Errors"). */
export async function run(
  context: AdminContext,
  documentId: string,
  actions: Action[],
): Promise<void> {
  const write = (await context.clients.write.execute(
    documentId,
    "main",
    actions.map((action) => context.ids.action(action)),
  )) as unknown as Execute;
  const { job } = await write.readable;
  const rejected = job.result?.actions.find(
    (action) => action.kind !== "applied",
  );
  if (rejected?.kind === "reducer-error")
    throw new GraphQLError(rejected.message ?? "The change was refused.", {
      extensions: { code: rejected.code ?? "INVALID_INPUT" },
    });
  if (rejected)
    fail("FORBIDDEN", rejected.reason ?? "The change was denied.", {
      requiredRole: "BOT",
    });
}

export async function draft(
  context: AdminContext,
  type: string,
  name: string,
  policy?: Policy,
) {
  // In trusted-team mode no document carries a policy: with the flags off a
  // reactor checks the policy but not the roster grants in it (04, Q38).
  const born = (await trustedTeam(context)) ? undefined : policy;
  const document = await context.clients.read.newDocument(type, {
    name,
    ...(born ? { initialState: { auth: born } } : {}),
  });
  // A drive's model keeps only `global` and `local` of the initial state, so
  // a policy goes on the drafted state, which the creating operation carries.
  if (born) (document.state as { auth?: unknown }).auth = born;
  return context.ids.header(document);
}

/**
 * The reactor's ADD_RELATIONSHIP action, written out here because the
 * reactor package carries WebAssembly and a host build refuses it as a
 * value import of built code.
 */
const childLink = (sourceId: string, targetId: string): Action => ({
  id: generateId(),
  type: "ADD_RELATIONSHIP",
  scope: "document",
  timestampUtcMs: new Date().toISOString(),
  input: { sourceId, targetId, relationshipType: "child" },
});

/**
 * Creates a document from creation actions stamped by the id source, and
 * links it to `parentId`, as the reactor client's own create and addFile
 * do with ids of their own.
 */
async function createStamped(
  context: AdminContext,
  document: PHDocument,
  parentId?: string,
) {
  const documentId = document.header.id;
  const stamp = (action: Action) => context.ids.action(action);
  const jobs = [
    {
      key: "create",
      documentId,
      scope: "document",
      branch: "main",
      actions: creationActions(
        document,
        document.header.protocolVersions ?? {},
      ).map(stamp),
      dependsOn: [] as string[],
    },
  ];
  if (parentId)
    jobs.push({
      key: "parent",
      documentId: parentId,
      scope: "document",
      branch: "main",
      actions: [stamp(childLink(parentId, documentId))],
      dependsOn: ["create"],
    });
  const batch = await context.clients.write.executeBatch({ jobs });
  await batch.readable;
  return documentId;
}

async function create(context: AdminContext, document: PHDocument) {
  if (context.ids.stampsCreation) {
    await createStamped(context, document);
    return;
  }
  const created = await context.clients.write.create(document);
  await created.readable;
}

export async function addTo(
  context: AdminContext,
  driveId: string,
  document: PHDocument,
  folder?: string,
) {
  if (context.ids.stampsCreation && !folder)
    return createStamped(context, document, driveId);
  const write = await context.clients.write.drives.addFile(
    driveId,
    document,
    folder,
  );
  await write.readable;
  return write.documentId;
}

export async function adopt(
  context: AdminContext,
  documentId: string,
  policy: Policy,
) {
  const grants = (await trustedTeam(context)) ? [] : adoptionGrants(policy);
  if (grants.length)
    await run(
      context,
      documentId,
      grants.map((grant) => setGrant({ grant }) as Action),
    );
}

/** Waits until the index holds the document, at most 2 seconds (18 "Administrative mutations"). */
export async function indexed(
  context: AdminContext,
  table: "workspaces" | "projects",
  id: string,
  predicate: (row: { head_operation_index: number }) => boolean = () => true,
): Promise<void> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const row = await context.index
      .selectFrom(table)
      .select("head_operation_index")
      .where("id", "=", id)
      .executeTakeFirst();
    if (row && predicate(row)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Waits, as `indexed` does, until the index knows the caller as a member: it answers them nothing before. */
export async function memberIndexed(
  context: AdminContext,
  workspaceId: string,
): Promise<void> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const row = await context.index
      .selectFrom("members")
      .select("address")
      .where("workspace_id", "=", workspaceId)
      .where("address", "=", context.caller)
      .executeTakeFirst();
    if (row) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function requireAllowed(context: AdminContext) {
  if (
    context.allowedAccounts.length &&
    !context.allowedAccounts.includes(context.caller)
  )
    fail("ACCOUNT_NOT_ALLOWED", "This Switchboard doesn't admit this account.");
}

// ---- Roles ----

export type WorkspaceState = {
  name: string;
  slug: string;
  rosters: RosterIds;
  switchboard: { address?: string | null; appKey: string; url?: string | null };
  formerSwitchboards?: {
    appKey: string;
    replacedAt: string;
    address?: string | null;
  }[];
  members: {
    id: string;
    address: string;
    handle: string;
    joinedAt?: string;
    [field: string]: unknown;
  }[];
  projects: {
    id: string;
    projectId: string;
    key: string | null;
    driveId: string;
    restricted: boolean;
    rosterId?: string | null;
  }[];
  agents: GlobalStateOf<typeof Workspace>["agents"];
  githubConnections: { id: string; ownerAddress: string }[];
};

export async function workspaceOf(context: AdminContext, workspaceId: string) {
  const document = await context.clients.read
    .get(workspaceId)
    .catch(() => undefined);
  if (document?.header.documentType !== "issueyard/workspace")
    return notFound("workspace");
  return {
    document,
    state: (document.state as unknown as { global: WorkspaceState }).global,
  };
}

type BotState = Pick<WorkspaceState, "switchboard" | "formerSwitchboards">;

/** The keys whose roster operations count: the bot's and, before `replacedAt`, its predecessors' (14 4). */
export const botOf = (state: BotState): BotKeys => ({
  current: state.switchboard.appKey,
  former: state.formerSwitchboards ?? [],
});

/** The caller's role from the rosters, or null when no roster holds them. */
export async function roleOf(
  context: AdminContext,
  state: BotState & { rosters: RosterIds },
): Promise<Role | null> {
  const { rosters } = state;
  for (const [roster, role] of [
    [rosters.owners, "OWNER"],
    [rosters.admins, "ADMIN"],
    [rosters.members, "MEMBER"],
    [rosters.guests, "GUEST"],
  ] as const)
    if (
      (await rosterAddresses(context, roster, state)).includes(context.caller)
    )
      return role;
  return null;
}

/** A workspace the caller isn't in is NOT_FOUND; one they're in below `role` is FORBIDDEN. */
export async function requireRole(
  context: AdminContext,
  workspaceId: string,
  role: Role,
) {
  const workspace = await workspaceOf(context, workspaceId);
  const held = await roleOf(context, workspace.state);
  if (held === null) return notFound("workspace");
  if (RANK[held] < RANK[role]) forbidden(role);
  return { ...workspace, role: held };
}

const probes = new Map<string, boolean>();

/**
 * Whether the reactor's enforcement flags are off (D6, 04 "Trusted-team
 * mode"). A reactor holds no decision model without `authEnforcement`, and
 * `evaluateActions` says so before it looks at anything else. The flags are
 * fixed for the life of the process, so each Switchboard is asked once.
 */
export async function probeTrustedTeam(
  client: Pick<IReactorClient, "evaluateActions">,
  hostKey: string,
): Promise<boolean> {
  const known = hostKey ? probes.get(hostKey) : undefined;
  if (known !== undefined) return known;
  let trusted = false;
  try {
    await client.evaluateActions("trusted-team-probe", "main", []);
  } catch (error) {
    trusted =
      error instanceof Error && error.name === "AuthEnforcementDisabledError";
  }
  if (hostKey) probes.set(hostKey, trusted);
  return trusted;
}

export const trustedTeam = (context: AdminContext) =>
  probeTrustedTeam(context.clients.write, context.host.key);

/** Whether something enforces the roles: the documents' policies, or the permission tables. */
export const rolesEnforced = async (context: AdminContext) =>
  !(await trustedTeam(context)) || !!(await context.roles?.());

/** `ROLE_UNAVAILABLE`: no guests where nothing enforces roles (04 "Trusted-team mode"). */
export async function requireAssignableRole(context: AdminContext, role: Role) {
  if (role === "GUEST" && !(await rolesEnforced(context)))
    fail("ROLE_UNAVAILABLE", "Guests aren't available in trusted-team mode.");
}

/**
 * The address this Switchboard signs as, or `SERVER_SIGNED_OUT`: its key's
 * Renown credential expires, and the next start then signs it out.
 */
export function requireBot(context: AdminContext) {
  if (!context.host.address)
    fail(
      "SERVER_SIGNED_OUT",
      "This Switchboard isn't signed in, so it can't act as a workspace's bot.",
    );
  return context.host.address;
}

/**
 * Who this Switchboard is in the permission tables and rosters. In
 * trusted-team mode no document carries a policy that names an address, and
 * the bot's operations count by its key (`signedByBot`), so a Switchboard
 * that isn't signed in to Renown acts under its key.
 */
export async function requireServer(context: AdminContext): Promise<string> {
  if (!context.host.address && (await trustedTeam(context)))
    return context.host.key;
  return requireBot(context);
}

/**
 * The addresses a roster holds, lowercase. With the workspace `state` they
 * come from the operations its bot signed, as roster sync folds them (14 4),
 * so another signer's `ADD_MEMBER` admits nobody. Without it the roster
 * document's own member list is read, as the workspace move does for the
 * bots roster, whose new entry the replaced key signs after `replacedAt`.
 */
export async function rosterAddresses(
  context: AdminContext,
  rosterId: string,
  state?: BotState,
): Promise<string[]> {
  if (state)
    return [
      ...rosterMembers(
        await readRosterOperations(context.botRead, rosterId).catch(() => []),
        botOf(state),
      ),
    ];
  const roster = await context.botRead.get(rosterId).catch(() => undefined);
  const members =
    (roster?.state as { global?: { members?: string[] } } | undefined)?.global
      ?.members ?? [];
  return members.map((address) => address.toLowerCase());
}

/** The roster model's `ADD_MEMBER` and `REMOVE_MEMBER`, for the bot to dispatch. */
export async function rosterActions(context: AdminContext) {
  const group = await context.clients.read.getDocumentModelModule(GROUP);
  const actions = group.actions as Record<string, (input: object) => Action>;
  return {
    add: (address: string) => actions.addMember({ address }),
    remove: (address: string) => actions.removeMember({ address }),
  };
}

/** Others wait for whoever joins: a Renown that is slow gets no longer. */
const PROFILE_MS = 1000;

/** The profile at Renown; without an answer soon `nameMembers` asks later. */
async function profileSoon(context: AdminContext, address: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), PROFILE_MS);
  });
  try {
    return await Promise.race([context.lookupProfile?.(address), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The profile `UPSERT_MEMBER_PROFILE` writes for an address that joins. The
 * name is `displayName` when the caller passed the account's, else the
 * one at Renown. The handle comes from that name, else from the one at
 * Renown, else the address stand-in, suffixed `-2`, `-3` and so on while
 * another member has it (P21).
 */
export async function newMemberProfile(
  context: AdminContext,
  taken: readonly { handle: string }[],
  address: string,
  displayName?: string | null,
) {
  const renown = displayName ? null : await profileSoon(context, address);
  const name = displayName ?? renown?.name ?? null;
  const handle = uniqueHandle(
    handleBase(name, renown?.name, address),
    taken.map((member) => member.handle),
  );
  return {
    id: context.ids.id(),
    address,
    handle,
    displayName: name,
    avatarUrl: renown?.userImage ?? null,
    githubLogin: null,
    githubUserId: null,
    autoWatch: null,
    joinedAt: at(context),
  };
}

// ---- Accounts ----

const homeSlug = (address: string) => `account-${address.slice(2, 10)}`;

export async function accountInfo(context: AdminContext) {
  const drive = await context.clients.read
    .get(homeSlug(context.caller))
    .catch(() => undefined);
  if (!drive) return null;
  // A reactor drive can't list its nodes (Q29): its files are the targets
  // of its outgoing relationships.
  const edges = (await context.clients.read
    .getOutgoingRelationshipEdges(drive.header.id)
    .catch(() => ({ results: [] }))) as { results: { targetId: string }[] };
  let account: PHDocument | undefined;
  for (const edge of edges.results) {
    const child = await context.clients.read
      .get(edge.targetId)
      .catch(() => undefined);
    if (child?.header.documentType === "issueyard/account") account = child;
  }
  if (!account) return null;
  const state = (
    account.state as unknown as {
      global: {
        address: string;
        displayName?: string | null;
        homeUrl: string;
        memberships?: unknown[];
        devices?: unknown[];
      };
    }
  ).global;
  return {
    address: state.address,
    displayName: state.displayName ?? null,
    homeUrl: state.homeUrl,
    driveId: drive.header.id,
    documentId: account.header.id,
    memberships: state.memberships ?? [],
    devices: state.devices ?? [],
    createdAt: account.header.createdAtUtcIso,
  };
}

/** `createAccount`: the home drive and the account document, or the existing account unchanged. */
export async function createAccount(context: AdminContext) {
  requireAllowed(context);
  const existing = await accountInfo(context);
  if (existing) return existing;
  const bot = await requireServer(context);
  const policy = accountPolicy(context.caller, bot);
  const drive = await draft(context, REACTOR_DRIVE, "Account", policy);
  drive.header.slug = homeSlug(context.caller);
  await context.permissions?.setDocumentProtection(drive.header.id, true);
  await create(context, drive);
  const account = await draft(context, "issueyard/account", "Account", policy);
  const accountId = await addTo(context, drive.header.id, account);
  await run(context, accountId, [
    Account.actions.initAccount({
      address: context.caller,
      homeUrl: context.url,
      at: at(context),
    }),
  ]);
  await context.permissions?.grantPermission(
    drive.header.id,
    context.caller,
    "WRITE",
    bot,
  );
  return (await accountInfo(context))!;
}

// ---- Workspaces and projects ----

/** `createWorkspace` in the steps of 02, undone after a failure past the slug reservation. */
export async function createWorkspace(
  context: AdminContext,
  input: { name: string; slug: string },
) {
  requireAllowed(context);
  const name = input.name.trim();
  if (name.length < 1 || name.length > 80)
    fail("NAME_INVALID", "A workspace name has 1 to 80 characters.");
  if (!SLUG.test(input.slug) || RESERVED_SLUGS.has(input.slug))
    fail(
      "SLUG_INVALID",
      "A slug starts with a letter and has 2 to 40 lowercase letters, digits and dashes.",
    );
  const bot = await requireServer(context);

  const rosterNames = [
    "owners",
    "admins",
    "members",
    "guests",
    "bots",
  ] as const;
  const rosterDrafts = await Promise.all(
    rosterNames.map((roster) =>
      draft(context, GROUP, roster, rosterPolicy([bot])),
    ),
  );
  const rosters = Object.fromEntries(
    rosterNames.map((roster, index) => [roster, rosterDrafts[index].header.id]),
  ) as RosterIds;
  const workspacePolicyNow = workspacePolicy(rosters, bot);
  const workspace = await draft(
    context,
    "issueyard/workspace",
    name,
    workspacePolicyNow,
  );
  const workspaceId = workspace.header.id;
  try {
    await reserveSlug(input.slug, workspaceId);
  } catch (error) {
    if ((error as { code?: string }).code === "SLUG_TAKEN")
      fail("SLUG_TAKEN", "Another workspace has this slug.");
    throw error;
  }

  const driveDraft = drivePolicy(rosters, bot);
  const drive = await draft(context, REACTOR_DRIVE, name, driveDraft);
  drive.header.slug = input.slug;
  drive.header.meta = { ...drive.header.meta, preferredEditor: WORKSPACE_APP };
  const driveId = drive.header.id;
  try {
    await context.permissions?.setDocumentProtection(driveId, true);
    await create(context, drive);
    for (const roster of rosterDrafts) await addTo(context, driveId, roster);
    const group = await context.clients.read.getDocumentModelModule(GROUP);
    const addMember = (
      group.actions as Record<string, (input: object) => Action>
    ).addMember;
    await run(context, rosters.owners, [
      addMember({ address: context.caller }),
    ]);
    if (context.host.address)
      await run(context, rosters.bots, [addMember({ address: bot })]);
    await addTo(context, driveId, workspace);
    const home = await accountInfo(context);
    const profile = await newMemberProfile(
      context,
      [],
      context.caller,
      home?.displayName,
    );
    await run(context, workspaceId, [
      Workspace.actions.initWorkspace({
        name,
        slug: input.slug,
        switchboard: {
          address: context.host.address,
          appKey: context.host.key,
          url: context.url,
        },
        rosters,
        settings: { defaultProjectId: null, autoWatch: true },
        at: at(context),
      }),
      Workspace.actions.upsertMemberProfile({ profile, at: at(context) }),
    ]);
    await adopt(context, driveId, driveDraft);
    await adopt(context, workspaceId, workspacePolicyNow);
    for (const address of new Set([context.caller, bot]))
      await context.permissions?.grantPermission(
        driveId,
        address,
        "WRITE",
        bot,
      );
    if (home)
      await run(context, home.documentId, [
        Account.actions.addMembership({
          id: context.ids.id(),
          workspaceId,
          driveId,
          ownerUrl: context.url,
          slug: input.slug,
          name,
          at: at(context),
        }),
      ]);
  } catch (error) {
    await context.clients.write
      .deleteDocument(driveId, "cascade" as never)
      .catch(() => undefined);
    await dropSlug(input.slug, workspaceId);
    throw error;
  }
  await indexed(context, "workspaces", workspaceId);
  return { workspaceId, driveId, slug: input.slug };
}

const DEFAULT_STATUSES = [
  ["Backlog", "BACKLOG", "#71717a", true, null, false],
  ["Todo", "UNSTARTED", "#6b7280", true, null, false],
  ["In Progress", "STARTED", "#eab308", true, null, false],
  ["In Review", "STARTED", "#8b5cf6", false, null, false],
  ["Done", "COMPLETED", "#22c55e", true, null, false],
  ["Canceled", "CANCELED", "#ef4444", true, "NOT_PLANNED", true],
] as const;

function validKey(key: string) {
  if (!KEY.test(key) || RESERVED_KEYS.has(key))
    fail(
      "KEY_INVALID",
      "A key is 1 to 10 capital letters and digits, starting with a letter.",
    );
}

async function reserve(workspaceId: string, key: string, projectId: string) {
  try {
    await reserveKey(workspaceId, key, projectId);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "DUPLICATE_KEY")
      fail("DUPLICATE_KEY", "Another project of this workspace has this key.");
    if (code === "KEY_FIXED")
      fail(
        "KEY_FIXED",
        "The project's first issue has a number, so its key is fixed.",
      );
    throw error;
  }
}

/**
 * The policy of a restricted project's drive: its roster reads it, members
 * and above add files, the bots do everything (Q38). The roster also holds
 * the project's guests, who have no editor grant, so a guest's Connect can't
 * add a document (04 "Guests"). Roles inside it come from the documents' own
 * policies, which are the workspace's template.
 */
function restrictedDrivePolicy(
  rosterId: string,
  rosters: RosterIds,
  bot: string,
): Policy {
  const policy = drivePolicy({ ...rosters, guests: rosterId }, bot);
  const readers = new Set([rosterId, rosters.bots]);
  return {
    ...policy,
    grants: policy.grants.filter(
      (grant) =>
        !grant.description?.startsWith("drive-reader-") ||
        ("group" in grant.principal && readers.has(grant.principal.group)),
    ),
  };
}

/**
 * A restricted project's own drive and roster, as `createWorkspace` makes the
 * workspace drive: the drive's id is protected before the drive exists, and
 * every document is born with its policy and adopted. The caller, the owners
 * and the admins go in the roster; table rows come from roster sync.
 */
async function createProjectDrive(
  context: AdminContext,
  workspace: WorkspaceState,
  name: string,
  bot: string,
) {
  const rosterDraft = await draft(context, GROUP, name, rosterPolicy([bot]));
  const rosterId = rosterDraft.header.id;
  const policy = restrictedDrivePolicy(rosterId, workspace.rosters, bot);
  const drive = await draft(context, REACTOR_DRIVE, name, policy);
  const driveId = drive.header.id;
  drive.header.slug = `restricted-${driveId.toLowerCase().slice(0, 12)}`;
  await context.permissions?.setDocumentProtection(driveId, true);
  await create(context, drive);
  await addTo(context, driveId, rosterDraft);
  const staff = new Set([
    context.caller,
    ...(await rosterAddresses(context, workspace.rosters.owners, workspace)),
    ...(await rosterAddresses(context, workspace.rosters.admins, workspace)),
  ]);
  const roster = await rosterActions(context);
  await run(
    context,
    rosterId,
    [...staff].map((address) => roster.add(address)),
  );
  await adopt(context, driveId, policy);
  return { driveId, rosterId };
}

/** A request that may be sent again: its id, and when it was made. */
export type Once = { id: string; at: string };

const ONCE_ID = /^[\w-]{8,64}$/;

/**
 * Gives a new document the id that the same request gives it again. Workspace
 * and caller are part of it, so that nobody can choose another document's id.
 */
export function onceHeader(
  document: PHDocument,
  { id, at }: Once,
  of: readonly string[],
): PHDocument {
  const { header } = document;
  // Asked for, not imported: the app brings this file into the browser
  // (editors/workspace-app/local-index-api.ts), where an import of a module of
  // Node keeps all of it from loading. Only a server is asked for this.
  const { createHash } = process.getBuiltinModule("node:crypto");
  const hex = createHash("sha256")
    .update(JSON.stringify([...of, id]))
    .digest("hex");
  const nonce = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  const createdAtUtcIso = new Date(at).toISOString();
  header.createdAtUtcIso = createdAtUtcIso;
  header.lastModifiedAtUtcIso = createdAtUtcIso;
  const isDerived = signaturePolicyOf(header) !== "legacy";
  if (isDerived) header.sig = { ...header.sig, nonce };
  header.id = isDerived
    ? deriveDocumentId({
        documentType: header.documentType,
        createdAtUtcIso,
        nonce,
        protocolVersions: header.protocolVersions ?? {},
      })
    : nonce;
  return document;
}

const notTheSame = (key: string) =>
  fail(
    "INVALID_INPUT",
    `This request was for the project ${key} already. Another project needs a request of its own.`,
  );

/** The project that this request made before; an entry has the request's id. */
const madeOnce = (
  { projects }: WorkspaceState,
  { id }: Once,
  /** The key that is asked for: another one is another request. */
  key: string,
) => {
  const entry = projects.find((one) => one.id === id);
  if (!entry?.key) return undefined;
  if (entry.key !== key) return notTheSame(entry.key);
  return { projectId: entry.projectId, driveId: entry.driveId, key };
};

/**
 * What is under a document's id: itself, that it was deleted, or nothing. A
 * deleted one may still be read, marked as such. Any other failed read throws.
 */
async function lyingUnder(
  { botRead }: AdminContext,
  id: string,
): Promise<PHDocument | "deleted" | undefined> {
  try {
    const document = await botRead.get(id);
    const { document: marks } = document.state as {
      document?: { isDeleted?: boolean };
    };
    return marks?.isDeleted ? "deleted" : document;
  } catch (error) {
    if (/not found/i.test(String(error))) return undefined;
    if (/deleted|purged/i.test(String(error))) return "deleted";
    throw error;
  }
}

/** Tries that were undone, whose documents' ids can't be used again. */
const MOST_UNDONE = 20;

/**
 * Gives the project of a request its id, and finds what the first try left
 * when it was stopped before its end. One that failed was deleted, and its id
 * with it, so the next try has another one.
 */
async function begunOnce(
  context: AdminContext,
  project: PHDocument,
  once: Once,
  {
    workspaceId,
    key,
    name,
  }: { workspaceId: string; key: string; name: string },
): Promise<{ key: string; name: string } | undefined> {
  for (let nth = 0; nth < MOST_UNDONE; nth++) {
    const again = nth === 0 ? [] : [String(nth)];
    const of = ["project", workspaceId, context.caller, ...again];
    const { id } = onceHeader(project, once, of).header;
    const left = await lyingUnder(context, id);
    if (left === "deleted") continue;
    if (!left) return undefined;
    const { global: begun } = left.state as unknown as {
      global: { key: string; name: string };
    };
    if (begun.name && (begun.key !== key || begun.name !== name))
      return notTheSame(begun.key);
    return begun;
  }
  return fail("INVALID_INPUT", "This request has failed too often.");
}

async function madeMeanwhile(
  context: AdminContext,
  workspaceId: string,
  once: Once,
  key: string,
  /** How long that may take, in milliseconds. */
  most: number,
) {
  const deadline = Date.now() + most;
  for (;;) {
    const found = await workspaceOf(context, workspaceId).catch(
      () => undefined,
    );
    const made = found && madeOnce(found.state, once, key);
    if (made || Date.now() > deadline) return made;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** `createProject`: an owner or admin adds a project to the workspace drive, or to a drive of its own. */
export async function createProject(
  context: AdminContext,
  input: {
    workspaceId: string;
    key: string;
    name: string;
    restricted?: boolean;
    icon?: string | null;
    color?: string | null;
    /** The same request again finds what the first one made, or ends it. */
    once?: Once | null;
  },
) {
  const { state: workspace, document } = await requireRole(
    context,
    input.workspaceId,
    "ADMIN",
  );
  const name = input.name.trim();
  if (name.length < 1 || name.length > 80)
    fail("NAME_INVALID", "A project name has 1 to 80 characters.");
  // A key that differs from a taken one only in case is DUPLICATE_KEY, so
  // the reservation, which ignores case, comes before the case check.
  validKey(input.key.toUpperCase());
  const icon = input.icon?.trim() || null;
  const color = input.color || null;
  if (color !== null && !isHexColor(color))
    fail("COLOR_INVALID", "A project color is a hex color like #6b7280.");
  if (icon !== null && !isTileIcon(icon))
    fail(
      "ICON_INVALID",
      "A project icon is short text or a PNG, JPEG, WebP or GIF data URL of at most 32 KiB.",
    );
  const restricted = input.restricted === true;
  if (restricted && (await trustedTeam(context)))
    fail(
      "RESTRICTED_UNAVAILABLE",
      "Restricted projects aren't available in trusted-team mode.",
    );
  const once = input.once ?? null;
  if (once) {
    if (restricted)
      fail("INVALID_INPUT", "Only an open project can be asked for once.");
    if (!ONCE_ID.test(once.id) || Number.isNaN(Date.parse(once.at)))
      fail("INVALID_INPUT", "That names no request.");
    const made = madeOnce(workspace, once, input.key);
    if (made) return made;
  }
  const bot = await requireServer(context);
  const workspaceDrive = await driveOf(context, document.header.id);
  const policy = projectPolicy(workspace.rosters, bot);
  const project = await draft(context, "issueyard/project", name, policy);
  const left = once
    ? await begunOnce(context, project, once, { ...input, name })
    : undefined;
  const projectId = project.header.id;
  const isBegun = Boolean(left?.name);
  await reserve(input.workspaceId, input.key, projectId);
  if (input.key !== input.key.toUpperCase()) {
    await releaseKey(input.workspaceId, projectId);
    validKey(input.key);
  }
  let ownDrive: string | undefined;
  let isMine = !once;
  try {
    let driveId = workspaceDrive;
    let rosterId: string | null = null;
    if (restricted) {
      const created = await createProjectDrive(context, workspace, name, bot);
      ownDrive = driveId = created.driveId;
      rosterId = created.rosterId;
    }
    if (!left) {
      await addTo(context, driveId, project);
      isMine = true;
    }
    const statuses = DEFAULT_STATUSES.map(
      ([statusName, category, color, isDefault, closeReason, collapsed]) => ({
        id: context.ids.id(),
        name: statusName,
        category,
        color,
        isDefault,
        closeReason,
        collapsedByDefault: collapsed,
      }),
    );
    const byName = (statusName: string) =>
      statuses.find((status) => status.name === statusName)!.id;
    const begin = [
      Project.actions.initProject({
        workspaceId: input.workspaceId,
        key: input.key,
        name,
        restricted,
        rosterId,
        statuses,
        features: {
          cycles: false,
          initiatives: true,
          estimates: false,
          subIssues: true,
        },
        automation: {
          agentStartedStatusId: byName("In Progress"),
          prOpenedStatusId: byName("In Review"),
          prMergedStatusId: byName("Done"),
          autoArchive: { completedDays: 28, canceledDays: 7 },
          completeParentWhenChildrenDone: false,
          closeChildrenWhenParentCloses: false,
        },
        at: at(context),
      }),
      ...(icon !== null || color !== null
        ? [Project.actions.setProjectDetails({ icon, color, at: at(context) })]
        : []),
    ];
    if (!isBegun) await run(context, projectId, begin);
    await adopt(context, projectId, policy);
    await run(context, input.workspaceId, [
      Workspace.actions.registerProject({
        entry: {
          id: once?.id ?? context.ids.id(),
          projectId,
          key: restricted ? null : input.key,
          driveId,
          restricted,
          rosterId,
          archived: false,
        },
        at: at(context),
      }),
    ]);
    if (restricted)
      await syncOwnedNow(context, input.workspaceId, workspaceDrive);
  } catch (error) {
    if (once) {
      const { code } = (error as { extensions?: { code?: unknown } })
        .extensions ?? { code: undefined };
      // Another server went on with what this one laid down: it is that one's now.
      if (/^already_?initialized$/i.test(String(code))) isMine = false;
      const isOthers =
        !isMine &&
        (await lyingUnder(context, projectId).then(
          (it) => it !== undefined && it !== "deleted",
          // One that only can't be read now isn't gone.
          () => true,
        ));
      // The same request there may have been faster: then it is made.
      const made = await madeMeanwhile(
        context,
        input.workspaceId,
        once,
        input.key,
        isOthers ? 10_000 : 2_000,
      );
      if (made) return made;
      // What another request began isn't this one's to undo.
      if (isOthers) throw error;
    }
    if (ownDrive)
      await context.clients.write
        .deleteDocument(ownDrive, "cascade" as never)
        .catch(() => undefined);
    else
      await context.clients.write
        .deleteDocument(projectId)
        .catch(() => undefined);
    await releaseKey(input.workspaceId, projectId);
    throw error;
  }
  await indexed(context, "projects", projectId);
  return {
    projectId,
    driveId: ownDrive ?? workspaceDrive,
    key: input.key,
  };
}

export async function driveOf(
  context: AdminContext,
  workspaceId: string,
): Promise<string> {
  const row = await context.index
    .selectFrom("workspaces")
    .select("drive_id")
    .where("id", "=", workspaceId)
    .executeTakeFirst();
  if (row) return row.drive_id;
  const edges = await context.clients.read
    .getIncomingRelationshipEdges(workspaceId)
    .catch(() => undefined);
  const parent = (
    edges as
      | { results?: { sourceId: string; relationshipType: string }[] }
      | undefined
  )?.results?.find(
    (edge) =>
      edge.relationshipType === "child" ||
      edge.relationshipType === "drive/child",
  );
  return parent?.sourceId ?? notFound("workspace");
}

/** `setProjectKey`: until the first number, an admin changes the key. */
export async function setProjectKey(
  context: AdminContext,
  args: { workspaceId: string; projectId: string; key: string },
) {
  const { state: workspace } = await requireRole(
    context,
    args.workspaceId,
    "ADMIN",
  );
  const entry = workspace.projects.find(
    (project) => project.projectId === args.projectId,
  );
  if (!entry) return notFound("project");
  validKey(args.key);
  await reserve(args.workspaceId, args.key, args.projectId);
  await run(context, args.projectId, [
    Project.actions.setProjectKey({ key: args.key, at: at(context) }),
  ]);
  await run(context, args.workspaceId, [
    Workspace.actions.updateProjectEntry({
      id: entry.id,
      key: args.key,
      archived: null,
      at: at(context),
    }),
  ]);
  return args.key;
}

/** `setHandle`: any member changes their own handle. */
export async function setHandle(
  context: AdminContext,
  args: { workspaceId: string; handle: string },
) {
  const { state } = await requireRole(context, args.workspaceId, "GUEST");
  if (!HANDLE.test(args.handle))
    fail(
      "HANDLE_INVALID",
      "A handle has up to 39 lowercase letters, digits and dashes.",
    );
  const own = state.members.find(
    (member) => member.address.toLowerCase() === context.caller,
  );
  if (!own) return notFound("member");
  if (
    state.members.some(
      (member) => member !== own && member.handle === args.handle,
    )
  )
    fail("DUPLICATE_HANDLE", "Another member has this handle.");
  await run(context, args.workspaceId, [
    Workspace.actions.upsertMemberProfile({
      profile: { ...own, handle: args.handle } as never,
      at: at(context),
    }),
  ]);
  return args.handle;
}

/**
 * `setMemberName`: a member's own profile takes the account's new name. A
 * handle that is still the address stand-in becomes one derived from the
 * name, unique in the workspace; a handle the member chose stays.
 */
export function setMemberName(
  context: AdminContext,
  args: { workspaceId: string; displayName: string },
): Promise<string> {
  // `nameMembers` writes the same profile.
  return serialized(args.workspaceId, async () => {
    const { state } = await requireRole(context, args.workspaceId, "GUEST");
    const displayName = validDisplayName(args.displayName);
    const own = state.members.find(
      (member) => member.address.toLowerCase() === context.caller,
    );
    if (!own) return notFound("member");
    const named = namedMember(own, displayName, state.members);
    if (own.displayName !== displayName || own.handle !== named.handle)
      await run(context, args.workspaceId, [
        Workspace.actions.upsertMemberProfile({
          profile: named as never,
          at: at(context),
        }),
      ]);
    return named.handle;
  });
}

const DELETABLE = new Set([
  "issueyard/issue",
  "issueyard/plan",
  "issueyard/initiative",
  "issueyard/dashboard",
  "issueyard/view",
]);

/** `deleteWorkspaceDocument`: the role rule of P18 for each kind, then the bot deletes it. */
export async function deleteWorkspaceDocument(
  context: AdminContext,
  args: { workspaceId: string; documentId: string },
) {
  const { role, state: workspace } = await requireRole(
    context,
    args.workspaceId,
    "GUEST",
  );
  const driveId = await driveOf(context, args.workspaceId);
  const document = await context.clients.read
    .get(args.documentId)
    .catch(() => undefined);
  if (!document) return notFound("document");
  const parent = await driveOf(context, args.documentId).catch(() => undefined);
  if (!parent) return notFound("document");
  if (parent !== driveId) {
    const restricted = workspace.projects.find(
      (entry) => entry.restricted && entry.driveId === parent,
    );
    if (!restricted) return notFound("document");
    const canReadRestricted =
      RANK[role] >= RANK.ADMIN ||
      (restricted.rosterId != null &&
        (
          await rosterAddresses(context, restricted.rosterId, workspace)
        ).includes(context.caller));
    if (!canReadRestricted) return notFound("document");
  }
  const type = document.header.documentType;
  if (!DELETABLE.has(type))
    fail(
      "DOCUMENT_KIND_UNSUPPORTED",
      "This kind of document can't be deleted here.",
    );
  const quarantined = await context.index
    .selectFrom("document_flags")
    .select("document_id")
    .where("document_id", "=", args.documentId)
    .where("reason", "=", "OFF_TEMPLATE")
    .executeTakeFirst();
  const global = (
    document.state as unknown as {
      global: {
        github?: unknown;
        createdBy?: { address?: string | null };
        private?: boolean;
        ownerAddress?: string | null;
        plans?: { planId?: string }[];
      };
    }
  ).global;
  const admin = RANK[role] >= RANK.ADMIN;
  if (quarantined) {
    if (!admin) forbidden("ADMIN");
  } else if (type === "issueyard/issue") {
    if (global.github)
      fail(
        "ISSUE_LINKED",
        "Stop tracking the GitHub issue before deleting the issue.",
      );
    const creator = String(global.createdBy?.address ?? "").toLowerCase();
    if (!admin && !(role === "MEMBER" && creator === context.caller))
      forbidden("ADMIN");
  } else if (type === "issueyard/view" && global.private) {
    if (String(global.ownerAddress ?? "").toLowerCase() !== context.caller)
      forbidden("OWNER");
  } else if (RANK[role] < RANK.MEMBER) forbidden("MEMBER");
  const plans =
    type === "issueyard/issue"
      ? await plansOfIssue(context, args.documentId, parent, global.plans ?? [])
      : [];
  noteBehind([args.documentId], { address: context.caller });
  await removeDocument(context, parent, args.documentId);
  for (const planId of plans) {
    noteBehind([planId], { address: context.caller });
    await removeDocument(context, parent, planId);
  }
  return true;
}

/**
 * The plans that go with a deleted issue. The issue's own list and the index
 * only suggest them: a member can write any id into an issue, and the server
 * deletes with its own rights, so each must be a plan of this issue in the
 * issue's drive.
 */
async function plansOfIssue(
  context: AdminContext,
  issueId: string,
  driveId: string,
  listed: readonly { planId?: string }[],
) {
  const indexed = await context.index
    .selectFrom("plans")
    .select("id")
    .where("issue_id", "=", issueId)
    .execute();
  const suggested = new Set([
    ...indexed.map((row) => row.id),
    ...listed.flatMap((entry) => entry.planId ?? []),
  ]);
  const plans: string[] = [];
  for (const id of suggested) {
    const plan = await context.clients.read.get(id).catch(() => undefined);
    if (plan?.header.documentType !== "issueyard/plan") continue;
    const { global } = plan.state as unknown as {
      global: { issueId?: string | null };
    };
    if (global.issueId !== issueId) continue;
    if ((await driveOf(context, id).catch(() => undefined)) !== driveId)
      continue;
    plans.push(id);
  }
  return plans;
}

/**
 * Removes a document's file node and deletes it. A reactor drive links its
 * files by relationship, so the node goes first to keep the drive from
 * pointing at a deleted document.
 */
export async function removeDocument(
  context: AdminContext,
  driveId: string,
  documentId: string,
) {
  const removed = await context.clients.write.drives
    .removeNode(driveId, documentId)
    .catch(() => undefined);
  await removed?.readable.catch(() => undefined);
  // Removing a reactor drive's node can delete the document with it.
  try {
    const deleted = await context.clients.write.deleteDocument(documentId);
    await deleted.readable;
  } catch (error) {
    if (
      !/was deleted/.test(
        error instanceof Error ? error.message : String(error),
      )
    )
      throw error;
  }
}

/** The operations a member's issue may run, for tests that check the template. */
export const memberIssueOperations = issueOperations.member;
