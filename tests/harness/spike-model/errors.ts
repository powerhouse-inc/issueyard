import { ph } from "document-model";

export const BotAlreadySet = ph.error("BotAlreadySet");
export const DuplicateItem = ph.error("DuplicateItem");
export const ItemNotFound = ph.error("ItemNotFound");
export const NotBot = ph.error("NotBot");
export const SignerUnavailable = ph.error("SignerUnavailable");
export const StaleRevision = ph.error("StaleRevision");
