import { isPlain } from "../../lib/plain-error.js";
import { tell } from "../../lib/tell.js";
import { t } from "../../strings/index.js";

/**
 * Why a file can't be shown, for whoever opened it. What the browser or a
 * library says about it goes to the console.
 */
export function whyNot(error: Error): string {
  if (isPlain(error.message)) return error.message;
  tell(error);
  return t("files.cantLong");
}
