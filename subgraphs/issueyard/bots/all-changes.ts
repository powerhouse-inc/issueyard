/** All that a bot may propose to change, in the order of its settings. */
import type { BotChange } from "./agreement.js";
import { changeOf, ISSUE_KINDS } from "./changes.js";
import { PROJECT_KINDS } from "./projects.js";

export const CHANGES: BotChange[] = [...ISSUE_KINDS, ...PROJECT_KINDS].map(
  changeOf,
);
