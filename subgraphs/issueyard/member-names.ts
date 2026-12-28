/** Names from Renown for members who have none here yet (04 "Who did what"). */
import { isAddressName } from "../../document-models/shared/display-name.js";
import { namedMember } from "../../document-models/shared/handles.js";
import { Workspace } from "../../document-models/workspace/index.js";
import { run, type AdminContext, type WorkspaceState } from "./admin.js";
import { serialized } from "./serialized.js";

type Member = WorkspaceState["members"][number];

/** Renown isn't asked again about somebody it had no name for until then. */
const AGAIN_MS = 10 * 60_000;
const asked = new Map<string, number>();

const isNameless = ({ displayName, address }: Member) =>
  typeof displayName !== "string" ||
  !displayName ||
  isAddressName(displayName, address);

const membersOf = async (context: AdminContext, workspaceId: string) => {
  const { state } = await context.botRead.get(workspaceId);
  return (state as unknown as { global: WorkspaceState }).global.members;
};

/** Gives members without a name the one they have at Renown, if any. */
export async function nameMembers(
  context: AdminContext,
  workspaceId: string,
): Promise<void> {
  const { lookupProfile } = context;
  if (!lookupProfile) return;
  const now = context.now().getTime();
  const names = new Map<string, string>();
  for (const member of await membersOf(context, workspaceId)) {
    const address = member.address.toLowerCase();
    const key = `${workspaceId} ${address}`;
    if (!isNameless(member) || now < (asked.get(key) ?? 0)) continue;
    asked.set(key, now + AGAIN_MS);
    const name = (await lookupProfile(address))?.name;
    if (name) names.set(address, name);
  }
  if (names.size === 0) return;
  await serialized(workspaceId, async () => {
    // As they are now: somebody may have chosen a name meanwhile.
    const members = [...(await membersOf(context, workspaceId))];
    const actions = [];
    for (const [i, member] of members.entries()) {
      const name = names.get(member.address.toLowerCase());
      if (!name || !isNameless(member)) continue;
      members[i] = namedMember(member, name, members);
      actions.push(
        Workspace.actions.upsertMemberProfile({
          profile: members[i] as never,
          at: context.now().toISOString(),
        }),
      );
    }
    if (actions.length > 0) await run(context, workspaceId, actions);
  });
}
