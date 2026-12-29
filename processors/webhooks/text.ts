/**
 * People's words in a message for another chat: they mean only themselves
 * there. A title can't break the link it stands in, make a line bold, or
 * notify anybody (14 §7).
 */

/** Takes no room; behind an @ it mentions nobody, and in front of a mark there is no mark. */
export const NOTHING = "\u200b";

/** Characters that show nothing, or turn the text around them. */
const HIDDEN =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B-\u001F\u007F\u200B\u202A-\u202E\u2066-\u2069\uE000-\uF8FF]/g;

/** The text on one line, at most `most` characters long. */
export function oneLine(text: string, most: number): string {
  const line = text
    .replace(/[\r\n\t]+/g, " ")
    .replace(HIDDEN, "")
    .replace(/\s+/g, " ")
    .trim();
  const letters = Array.from(line);
  return letters.length <= most
    ? line
    : `${letters
        .slice(0, most - 1)
        .join("")
        .trimEnd()}…`;
}

/** More than an excerpt has; whole descriptions would take seconds. */
const MOST_READ = 5000;
/** A mention, also of somebody with brackets in their name. */
const MENTION =
  /\[((?:[^[\]\n]|\[[^[\]\n]*\])*)\]\(mention:[^)\n]*\)|\]\(mention:[^)\n]*\)?/g;

/** The words of a comment or a description without the Markdown, on one line. */
export function excerptOf(markdown: string, most: number): string {
  const words = markdown
    .slice(0, MOST_READ)
    .replace(/<!--[^]*?(?:-->|$)/g, "")
    .replace(/^\s*(?:```|~~~).*$/gm, "")
    .replace(MENTION, (_, name?: string) => name ?? "]")
    // A picture is only named, and a link or a mention is what it is called:
    // where a mention leads is somebody's address.
    .replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, (_, name: string) => name || "🖼")
    // A link at the end may be cut off in its address.
    .replace(/\[([^\]\n]*)\]\([^)\n]*(?:\)|$)/g, "$1")
    .replace(/^\s*(?:>\s?|#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?)+/gm, "")
    .replace(/\*\*|~~|`/g, "")
    .replace(/(?<![\w*_])([*_])(?=\S)([^*_\n]*[^\s*_])\1(?![\w*_])/g, "$2");
  return oneLine(words, most);
}

/** What keeps the beginning of a line from being a heading, a list or a quote. */
export const plainStart = (text: string): string =>
  /^(?:[-+#>=]|\d+[.)])/.test(text) ? NOTHING : "";

const quiet = (text: string) =>
  text.replace(/@(?=\S)/g, (at, i: number) =>
    // Not in ann@example.com.
    /[\p{L}\p{N}]$/u.test(text.slice(0, i)) ? at : at + NOTHING,
  );

/** How a chat writes what a message is made of. */
export type Dialect = {
  words: (text: string) => string;
  strong: (text: string) => string;
  link: (label: string, url: string | null) => string;
  quote: (text: string) => string;
};

/** Characters that would end an address in a link. */
const addressFor = (url: string) =>
  new URL(url).href.replace(
    /[()<>|*`\\[\]\s]/g,
    (one) =>
      `%${one.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
  );

const URLS = /(https?:\/\/[^\s<>()[\]*`|\\]+)/;

function markdown(angle: Record<"&" | "<" | ">", string>): Dialect {
  const words = (text: string) =>
    quiet(text)
      // A \ is a \, also in front of a mark that gets one of its own.
      .replace(/\\/g, `\\${NOTHING}`)
      .replace(/[*_~`[\]|]/g, "\\$&")
      .replace(/[&<>]/g, (one) => angle[one as "&"]);
  const strong = (text: string) =>
    text.includes("*") || !text ? words(text) : `**${words(text)}**`;
  return {
    words,
    strong,
    link(label, url) {
      if (!url) return strong(label);
      // An address in a link's name keeps some chats from making it a link.
      let name = label.replace(/:\/\//g, `:${NOTHING}//`);
      // And its brackets have to come in pairs.
      if (/[[\]]/.test(name.replace(/\[[^[\]]*\]/g, "")))
        name = name.replace(/\[/g, "(").replace(/\]/g, ")");
      return `[${words(name)}](${addressFor(url)})`;
    },
    quote(text) {
      const said = text
        .split(URLS)
        .map((part, i) => (i % 2 === 1 ? part : words(part)))
        .join("");
      return `> ${plainStart(text)}${said}`;
    },
  };
}

/** Markdown as Power Chat, Mattermost and others read it in `{"text": …}`. */
export const MARKDOWN = markdown({ "&": "&amp;", "<": "&lt;", ">": "&gt;" });
export const DISCORD = markdown({ "&": "&", "<": "\\<", ">": "\\>" });

const slackWords = (text: string) =>
  quiet(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

/**
 * Slack has no way to write a * that is one, so its messages go out with
 * formatting turned off; a link is no formatting there.
 */
export const SLACK: Dialect = {
  words: slackWords,
  strong: slackWords,
  link: (label, url) =>
    url
      ? `<${slackWords(addressFor(url))}|${slackWords(label)}>`
      : slackWords(label),
  quote: (text) => `“${slackWords(text)}”`,
};
