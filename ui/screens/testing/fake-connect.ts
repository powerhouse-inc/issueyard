// Connect around Issueyard, for tests of what it reads and writes on the
// Switchboard: a store with a reactor of its own, and somebody signed in.
import {
  bindPHStoreToWindow,
  createPHStore,
  type PHGlobal,
} from "@powerhousedao/reactor-browser";
import { ALICE } from "./documents.js";

type User = { address: string; networkId: string; chainId: number };
type OnUser = (user: User | undefined) => void;

export class FakeRenown {
  readonly did = "did:key:connect";
  user: User | undefined;
  readonly #listeners = new Set<OnUser>();

  on(_event: "user", listener: OnUser) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  signIn(address: string | undefined) {
    this.user = address
      ? { address, networkId: "eip155", chainId: 1 }
      : undefined;
    for (const listener of [...this.#listeners]) listener(this.user);
  }

  getBearerToken = () => Promise.resolve(`token of ${this.user?.address}`);

  get signer() {
    const { user, did } = this;
    return {
      user,
      app: { name: "Connect", key: did },
      signAction: () =>
        Promise.resolve([`by ${user?.address}`, "", "", "", ""]),
    };
  }
}

/** The page's store, and who is signed in. */
export function fakeConnect(values: Partial<Record<keyof PHGlobal, unknown>>) {
  const renown = new FakeRenown();
  renown.signIn(ALICE);
  const store = createPHStore({ renown, ...values } as never);
  bindPHStoreToWindow(store);
  return { store, renown };
}
