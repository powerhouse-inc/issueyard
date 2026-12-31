import catalog from "../../packages/agent-client/src/errors.json" with { type: "json" };
import { formatDateTime, t } from "../strings/index.js";
import { IndexApiError } from "./index-api.js";
import { isPlain, plainError } from "./plain-error.js";
import { tell } from "./tell.js";

const sentences = new Map(
  catalog.errors.map((entry) => [entry.code, entry.sentence.en]),
);

const screamingSnake = (name: string) =>
  name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase();

type Failure = { message?: string; code?: string; kind?: string };

/** The code of an error that has a sentence, wherever the error names it. */
function knownCodeOf(error: Failure): string | undefined {
  if (error.kind === "denied") return "DENIED";
  if (error.code && sentences.has(error.code)) return error.code;
  const message = error.message ?? "";
  if (sentences.has(message)) return message;
  for (const word of message.split(/[^A-Za-z_]+/)) {
    const code = screamingSnake(word);
    if (sentences.has(code)) return code;
  }
  return error.code && knownSentence(error.code) ? error.code : undefined;
}

/**
 * The catalog code of an error a reducer, a policy or the index subgraph
 * raised: a GraphQL code as is, a reducer error's class name in
 * SCREAMING_SNAKE_CASE (17 "Naming"), or DENIED for a policy refusal. One
 * without a sentence of its own goes to the console.
 */
export function errorCodeOf(error: Failure): string {
  const known = knownCodeOf(error);
  if (known) return known;
  tell(error);
  return error.code ?? "UNKNOWN";
}

/** The sentence of a code the app knows, or undefined for any other. */
export function knownSentence(code: string): string | undefined {
  if (code === "DENIED") return t("error.denied");
  if (code === "NETWORK") return t("error.network");
  return sentences.get(code);
}

/** The sentence the UI shows for `code` (17 "Error catalog"). */
export const errorSentence = (code: string): string =>
  knownSentence(code) ?? t("error.unknown");

/** An error in full, for bug reports only: its code and message. */
export function rawError(error: unknown): string {
  if (typeof error !== "object" || error === null) return String(error);
  const { code, message } = error as { code?: unknown; message?: unknown };
  const text = typeof message === "string" && message ? message : "";
  if (typeof code !== "string") return text || JSON.stringify(error);
  return !text ? code : text.includes(code) ? text : `${code}: ${text}`;
}

/**
 * `reason` when it already reads as a sentence, such as "The folder doesn't
 * exist.". Undefined when it holds a path, a URL, a code, a number or a word
 * for programmers, which must not be shown.
 */
export function plainSentence(reason: string): string | undefined {
  const text = reason.trim();
  return /^[A-Za-z][A-Za-z ,.'’-]*\.$/.test(text) &&
    !/[A-Z_]{4,}|\.\w/.test(text) &&
    isPlain(text)
    ? text
    : undefined;
}

/**
 * Why something failed, in a sentence people can read: the catalog's, or the
 * error's own when it is one. Undefined for any other error, whose text must
 * not be shown (12 §4.8). A shell command rejects with a string.
 */
export function reasonOf(error: unknown): string | undefined {
  const known =
    typeof error === "object" && error !== null
      ? knownSentence(knownCodeOf(error) ?? "UNKNOWN")
      : undefined;
  return (
    known ??
    (error instanceof IndexApiError
      ? undefined
      : plainSentence(rawError(error)))
  );
}

/**
 * What to say where one sentence is all there is: the reason, or what we
 * couldn't do (`what`, such as "save this view") and what to do now.
 */
export function sentenceFor(error: unknown, what?: string): string {
  const isAnswer = error instanceof IndexApiError;
  if (!isAnswer || error.code !== "NETWORK") {
    const reason = reasonOf(error);
    if (reason) return reason;
    // What the index says is for programmers, also when it reads as a sentence.
    return plainError(isAnswer ? { cause: error } : error, what);
  }
  // Before Issueyard is loaded there, everything is "not found".
  const starts = error.message === "HTTP 404";
  return plainError(starts ? { status: 503, cause: error } : error, what);
}

/** `reasonOf` for `Failure`, or `fallback` with the raw error to copy. */
export function explained(error: unknown, fallback: string) {
  const sentence = reasonOf(error);
  if (sentence) return { text: sentence };
  tell(error);
  return {
    text: fallback,
    details: [
      [t("failure.error"), rawError(error)],
      [t("failure.time"), formatDateTime(new Date())],
    ] as const,
  };
}
