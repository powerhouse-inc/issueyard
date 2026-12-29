// Strings of the members and roles screens (owner: lane L1a). A key lives in one area file only (areas.test.ts).
export const membersStrings = {
  "members.trustedBanner":
    "Roles are advisory in this workspace: any member can change anything with a raw client. Only add people you trust.",
  "members.roleOf": "Role of {name}",
  "members.remove": "Remove",
  "members.more": "More for {name}",
  "members.copyAddress": "Copy wallet address",
  "members.removeFromWorkspace": "Remove from workspace",
  "members.noName": "No name yet",
  "members.noName.title": "Hasn't added a name yet",
  "members.remove.title": "Remove {name}?",
  "members.remove.description":
    "{name} loses access to this workspace and the projects in it. Their issues and comments stay, shown as a former member. Their private views and agents are removed.",
  "members.remove.confirm": "Remove member",
  "members.remove.working": "Removing…",
  "members.ownerOnly": "Only an owner changes an owner.",

  "members.add.title": "Add people",
  "members.add.description":
    "Enter each person's wallet address and choose their role. They get in the first time they sign in and open this workspace.",
  "members.add.addresses": "Wallet addresses",
  "members.add.addresses.placeholder":
    "0x… One on each line, or separated by commas.",
  "members.add.role": "Role",
  "members.add.submit":
    "{count, plural, =0 {Add} one {Add # person} other {Add # people}}",
  "members.add.working": "Adding…",
  "members.add.none": "Enter at least one wallet address.",
  "members.add.wrong":
    "{count, plural, one {“{list}” isn't a wallet address.} other {These aren't wallet addresses: {list}.}} A wallet address starts with 0x and has 42 characters.",
  "members.add.tooMany":
    "You can add up to {max} people at a time. Add the others afterwards.",
  "members.add.done":
    "{count, plural, one {Added # person as {role}.} other {Added # people as {role}.}} They get in the first time they sign in and open this workspace.",
  "members.add.already":
    "{count, plural, one {{list} is already here and keeps their role.} other {{list} are already here and keep their roles.}} You can change a role in the list below.",
  "members.add.copyLink": "Copy the link to send them",
  "members.add.copied": "Link copied",
  "members.add.notAllowed":
    "Only owners and admins can add people, change roles or remove people.",
  "members.add.yourRole": "Your role is {role}.",
  "members.add.ask": "Ask {names}.",
  "members.added.title":
    "{count, plural, one {# person added, not here yet} other {# people added, not here yet}}",
  "members.added.description":
    "They can get in with their role. They join the members below the first time they open this workspace.",
  "members.added.badge": "Not here yet",
  "members.added.badge.title": "Added, and hasn't opened this workspace yet",
  "members.added.remove.description":
    "{name} can no longer open this workspace. You can add them again later.",
  "members.added.remove.confirm": "Remove",

  "workspace.leave.title": "Leave workspace",
  "workspace.leave.description":
    "You lose access to {name}. An owner can add you again.",
  "workspace.leave.open": "Leave workspace",
  "workspace.leave.lastOwner":
    "You're the only owner of {name}. Make someone else an owner before you leave, or delete the workspace.",
  "members.lastOwner":
    "A workspace needs at least one owner. Make someone else an owner first.",
  "workspace.leave.confirm": "Leave workspace",
  "workspace.leave.working": "Leaving…",
  "workspace.delete.title": "Delete workspace",
  "workspace.delete.description":
    "Deletes {name}, every project and issue, and removes every member. This can't be undone.",
  "workspace.delete.open": "Delete workspace",
  "workspace.delete.typeSlug": "Type {slug} to confirm",
  "workspace.delete.confirm": "Delete workspace",
  "workspace.delete.working": "Deleting…",

  "project.create.restricted": "Restricted",
  "project.create.restricted.description":
    "Only the people you add, plus owners and admins, can see this project. You can't change this later.",

  "members.status.removed": "You no longer have access to {name}",
  "members.status.deleted": "{name} was deleted",
} as const;
