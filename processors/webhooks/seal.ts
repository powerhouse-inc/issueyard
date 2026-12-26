/** Addresses, secrets and waiting messages lie sealed in the tables (14 §6). */
import { decryptToken, encryptToken } from "../github-sync/crypto.js";

export const sealText = (text: string, key: Buffer): string =>
  encryptToken(text, key);

/** Undefined when it was sealed with another key. */
export function openText(sealed: string, key: Buffer): string | undefined {
  try {
    return decryptToken(sealed, key);
  } catch {
    return undefined;
  }
}
