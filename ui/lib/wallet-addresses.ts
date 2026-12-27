// What somebody types or pastes into "Wallet addresses" (Settings → Members).

const ADDRESS = /^0x[0-9a-f]{40}$/;

/** How many addresses `addMembers` takes in one call (18). */
export const ADD_MEMBERS_MAX = 50;

/**
 * The wallet addresses in `text`, lowercase and once each, in the order they
 * were given, and the pieces that aren't one. Addresses come one on a line
 * or separated by commas, semicolons or spaces, as a pasted list has them.
 */
export function parseAddresses(text: string): {
  addresses: string[];
  wrong: string[];
} {
  const addresses = new Set<string>();
  const wrong = new Set<string>();
  for (const piece of text.split(/[\s,;]+/)) {
    // A list copied from a sentence or from code has quotes and a full stop.
    const word = piece.replace(/^["'`([<]+|["'`)\]>.]+$/g, "");
    if (!word) continue;
    const address = word.toLowerCase();
    if (ADDRESS.test(address)) addresses.add(address);
    else wrong.add(word);
  }
  return { addresses: [...addresses], wrong: [...wrong] };
}
