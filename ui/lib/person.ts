import { getPHStore, type PHGlobal } from "@powerhousedao/reactor-browser";
import { onConnectChange } from "./own-store.js";

/** The person signed in to Connect at this moment. */
export const signedIn = (): string | undefined =>
  getPHStore()?.renown?.user?.address.toLowerCase();

/**
 * Calls `listener` with who is signed in whenever that changes or Connect sets
 * something in its store, also when no part of Issueyard is on the screen.
 */
export function onPerson(
  listener: (person: string | undefined) => void,
): () => void {
  let renown: PHGlobal["renown"];
  let stopRenown: (() => void) | undefined;
  const follow = () => {
    const now = getPHStore()?.renown;
    if (now === renown) return;
    stopRenown?.();
    renown = now;
    stopRenown = now?.on("user", (user) =>
      listener(user?.address.toLowerCase()),
    );
  };
  const stopConnect = onConnectChange(() => {
    follow();
    listener(signedIn());
  });
  follow();
  return () => {
    stopConnect();
    stopRenown?.();
  };
}
