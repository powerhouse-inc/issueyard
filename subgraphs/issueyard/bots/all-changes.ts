/** All that a bot may propose to change, in the order of its settings. */
import type { BotChange } from "./agreement.js";
import { changeOf, ISSUE_KINDS } from "./changes.js";
import { MOVING_KINDS } from "./moving.js";
import { PROJECT_KINDS } from "./projects.js";
import { SAVED_KINDS } from "./saved-changes.js";

export const CHANGES: BotChange[] = [
  ...ISSUE_KINDS,
  ...MOVING_KINDS,
  ...PROJECT_KINDS,
  ...SAVED_KINDS,
].map(changeOf);
