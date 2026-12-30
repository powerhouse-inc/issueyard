// The policy a new document is born with (04 "Policies"), and when it isn't
// attached. With the reactor's four enforcement flags off (04 "Trusted-team
// mode") no document carries a policy: a reactor still checks a policy a
// document carries, without its roster grants, so a member's Connect would
// refuse its own writes and hide the document from her (Q38). The flags are a
// setting of the Connect that runs us, which isn't always our own build, so
// they are asked for where the document is made.

type Probe = {
  evaluateActions(
    documentId: string,
    branch: string,
    actions: never[],
  ): Promise<unknown>;
};

const probes = new WeakMap<object, Promise<boolean>>();

/**
 * Whether this Connect's reactor decides writes by policy. A reactor holds no
 * decision model without `authEnforcement`, and `evaluateActions` says so
 * before it looks at anything else, which is how the Switchboard reads its
 * own flags too (`probeTrustedTeam`, subgraphs/issueyard/admin.ts). The flags
 * are fixed for the life of the page, so each client is asked once.
 */
export function enforcesPolicies(client: object): Promise<boolean> {
  // Our own client asks its Switchboard, and again when it got no answer.
  const { enforcesPolicies: ask } = client as {
    enforcesPolicies?: () => Promise<boolean>;
  };
  if (ask) return ask();
  const known = probes.get(client);
  if (known) return known;
  // The split client keeps it with the reads or the writes, by release.
  const { read, write } = client as { read?: object; write?: object };
  const probe = [write, read, client].find(
    (part) => typeof (part as Partial<Probe>)?.evaluateActions === "function",
  ) as Probe | undefined;
  // A reactor that can't be asked is taken to enforce, as every release before the flags did.
  const asked = probe
    ? probe.evaluateActions("policy-probe", "main", []).then(
        () => true,
        (error: unknown) =>
          !(
            error instanceof Error &&
            error.name === "AuthEnforcementDisabledError"
          ),
      )
    : Promise.resolve(true);
  probes.set(client, asked);
  return asked;
}

/** Puts `policy` on a document that isn't stored yet, unless this reactor's flags are off. */
export async function attachPolicy(
  client: object,
  draft: { state: object },
  policy: unknown,
): Promise<void> {
  if (await enforcesPolicies(client))
    (draft.state as { auth?: unknown }).auth = policy;
}
