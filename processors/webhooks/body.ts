/** What is posted: a message in the words of the chat it is for, or JSON (18 "Webhook bodies"). */
import { chatMessage, leftOutText, testText } from "./message.js";
import { eventsOf, type EventName, type News, type Person } from "./news.js";
import type { WebhookForm } from "./schema.js";
import { DISCORD, MARKDOWN, SLACK, type Dialect } from "./text.js";

/** What a webhook is told: news, how much was left out, or a test. */
export type Telling =
  | { is: "news"; news: News }
  | { is: "left_out"; count: number; at: string; workspace: News["workspace"] }
  | { is: "test"; by: string; at: string; workspace: News["workspace"] };

export const eventOf = (told: Telling): EventName =>
  told.is === "news" ? eventsOf(told.news)[0] : told.is;

const DISCORD_HOSTS = new Set([
  "discord.com",
  "ptb.discord.com",
  "canary.discord.com",
  "discordapp.com",
]);
const SLACK_HOSTS = new Set(["hooks.slack.com", "hooks.slack-gov.com"]);

const chatOf = (host: string) =>
  DISCORD_HOSTS.has(host) ? "discord" : SLACK_HOSTS.has(host) ? "slack" : null;

/**
 * Discord also answers at `…/slack` and `…/github`, which want other bodies
 * than its own.
 */
export function plainAddress(url: URL): void {
  if (chatOf(url.host) === "discord")
    url.pathname = url.pathname.replace(/\/(?:slack|github)\/?$/, "");
}

const DISCORD_MOST = 2000;
/** Discord's flag for a message whose links show no preview. */
const NO_PREVIEWS = 4;

function fitDiscord(text: string): string {
  if (text.length <= DISCORD_MOST) return text;
  const first = text.split("\n")[0];
  if (first.length <= DISCORD_MOST) return first;
  let cut = "";
  for (const ch of first) {
    if (cut.length + ch.length >= DISCORD_MOST) break;
    cut += ch;
  }
  return `${cut.trimEnd()}…`;
}

function chatBody(told: Telling, host: string, path: string): object {
  const said = (to: Dialect, short = false) =>
    told.is === "news"
      ? chatMessage(told.news, to, false, short).text
      : told.is === "test"
        ? testText(told.by, told.workspace.name, to)
        : leftOutText(told.count);
  switch (chatOf(host)) {
    case "discord": {
      const text = said(DISCORD);
      return {
        content:
          text.length <= DISCORD_MOST ? text : fitDiscord(said(DISCORD, true)),
        allowed_mentions: { parse: [] },
        flags: NO_PREVIEWS,
      };
    }
    case "slack":
      return {
        text: said(SLACK),
        mrkdwn: false,
        unfurl_links: false,
        unfurl_media: false,
      };
    default:
      if (told.is === "news" && /\/webhooks\/[a-f0-9]{32,}$/.test(path))
        return chatMessage(told.news, MARKDOWN, true);
      return { text: said(MARKDOWN) };
  }
}

const personIn = ({ name, handle }: Person) => ({ name, handle });

function jsonBody(told: Telling, delivery: string): object {
  if (told.is === "left_out") {
    const { at, workspace, count } = told;
    return { event: "left_out", delivery, at, workspace, count };
  }
  if (told.is === "test") {
    const { at, workspace } = told;
    return { event: "test", delivery, at, workspace };
  }
  const { news } = told;
  const events = eventsOf(news);
  return {
    event: events[0],
    events,
    delivery,
    at: news.at,
    workspace: news.workspace,
    project: news.project,
    issue: { ...news.issue, assignees: news.issue.assignees.map(personIn) },
    actor: news.actor,
    changes: {
      ...(news.status && { status: news.status }),
      ...(news.assigned && {
        assignees: { added: news.assigned.map(personIn) },
      }),
      ...(news.priority && { priority: news.priority }),
      ...(news.dueDate && { dueDate: news.dueDate }),
    },
    comments: (news.comments ?? []).map(({ id, internal, text }) => ({
      id,
      internal,
      excerpt: text,
    })),
  };
}

export function bodyOf(
  told: Telling,
  delivery: string,
  to: { form: WebhookForm; host: string },
  path = "",
): string {
  return JSON.stringify(
    to.form === "JSON"
      ? jsonBody(told, delivery)
      : chatBody(told, to.host, path),
  );
}
