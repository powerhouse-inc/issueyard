/**
 * Words from outside, as an issue may hold them (14 §7): they stay text. The
 * Markdown is kept, whose renderer lets no HTML and no script through, but
 * nothing in it mentions anybody, and nothing hides in it.
 */
import { parseMentions } from "../../../packages/notify/src/index.js";

/** Takes no room; behind an @ it mentions nobody. */
const NOTHING = "\u200b";

/**
 * Characters that show nothing, or turn the text around them: a reader
 * wouldn't see what a bot reads. New lines and tabs stay.
 */
const HIDDEN =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B\u200E\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB\uE000-\uF8FF\u{E0000}-\u{E0FFF}\u{F0000}-\u{10FFFF}]/gu;

const plain = (text: string) =>
  text.toWellFormed().replace(/\r\n?/g, "\n").replace(HIDDEN, "");

/** At most `most` characters, without half a letter at the end. */
export function cut(text: string, most: number): string {
  if (text.length <= most) return text;
  return `${text
    .slice(0, most - 1)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd()}…`;
}

/**
 * Several lines of Markdown that mention nobody. It is cut before anything is
 * looked for in it: what the cut leaves open, such as code, is what will be
 * read, and what is cut off costs nothing.
 */
export function outsideText(text: string, most: number): string {
  const words = cut(plain(text).trim(), most)
    // Also one that leads nowhere would look like somebody.
    .replace(/\bmention:(?=0x|agent:)/gi, `mention${NOTHING}:`);
  // An @ in code is left alone, so that it can still be copied.
  const quiet =
    parseMentions(words).length === 0
      ? words
      : words
          .replace(/https?:\/\/[^\s<>()]+/g, (url) => url.replace(/@/g, "%40"))
          .replace(/@(?=[A-Za-z0-9_])/g, `@${NOTHING}`);
  return cut(quiet, most);
}

/** One line, for a title or a name. */
export const outsideLine = (text: string, most: number): string =>
  cut(plain(text).replace(/\s+/g, " ").trim(), most);
