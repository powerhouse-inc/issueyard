/**
 * What a delivery says (18 "What a webhook takes"). Four forms, because each
 * opens the door to many senders at once: our own JSON for whoever writes the
 * request themselves, the chat message that nearly every service can send,
 * plain text for a script, and the alerts of Prometheus and Grafana, which
 * carry an id and say when a thing is over. Everything here is a stranger's.
 */
import { createHash } from "node:crypto";
import {
  DESCRIPTION_MAX,
  TITLE_MAX,
} from "../../../document-models/issue/v2/rules.js";
import type { Priority } from "../../../processors/webhooks/index.js";
import { cut, outsideLine, outsideText } from "./text.js";

/** One thing somebody tells of. */
export type Item = {
  /** Null when it is only about an issue that is there. */
  title: string | null;
  description: string;
  /** What the sender calls it; the same id is the same issue. */
  id: string | null;
  /** Whether it goes on or is over; null when it says neither. */
  state: "open" | "solved" | null;
  comment: string | null;
  priority: Priority | null;
  labels: string[];
};

/** Why it can't be read, for the sender. */
export class Unreadable extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const MOST_ALERTS = 25;
const MOST_ID = 500;
const MOST_LINK = 2_000;
const MOST_LABELS = 20;
const MOST_COMMENT = 10_000;
/** A longer first line is a text and not a title. */
const LONG_TITLE = 200;
/** A title is looked for in so much of the first line. */
const TITLE_WITHIN = 2_000;

type Values = Record<string, unknown>;

const isObject = (value: unknown): value is Values =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): string =>
  typeof value === "string"
    ? value.trim()
    : typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : "";

const PRIORITIES: Record<string, Priority> = {
  urgent: "URGENT",
  critical: "URGENT",
  high: "HIGH",
  warning: "HIGH",
  medium: "MEDIUM",
  low: "LOW",
  info: "LOW",
  none: "NONE",
};
const priorityIn = (value: unknown) => {
  const name = str(value).toLowerCase();
  return Object.hasOwn(PRIORITIES, name) ? PRIORITIES[name] : null;
};

const STATES: Record<string, Item["state"]> = {
  open: "open",
  firing: "open",
  alerting: "open",
  solved: "solved",
  resolved: "solved",
  closed: "solved",
  ok: "solved",
};
function stateIn(value: unknown): Item["state"] {
  const name = str(value).toLowerCase();
  if (!name) return null;
  if (Object.hasOwn(STATES, name)) return STATES[name];
  throw new Unreadable(422, 'A "state" is "open" or "solved".');
}

/** Many services write `status`, and other words than these in it, too. */
function stateOf({ state, status }: Values): Item["state"] {
  if (str(state)) return stateIn(state);
  const name = str(status).toLowerCase();
  return Object.hasOwn(STATES, name) ? STATES[name] : null;
}

/** An address on the web, as a line under the description. Nobody fetches it. */
function linkLine(value: unknown): string {
  const link = str(value);
  if (!link || link.length > MOST_LINK || !URL.canParse(link)) return "";
  const url = new URL(link);
  if (url.protocol !== "https:" && url.protocol !== "http:") return "";
  url.username = url.password = "";
  return `<${url.href.replace(/[<>\s@]/g, encodeURIComponent)}>`;
}

const joined = (...parts: string[]) => parts.filter(Boolean).join("\n\n");
const described = (text: string, link = "") =>
  joined(outsideText(text, DESCRIPTION_MAX - link.length - 2), link);

function idIn(value: unknown): string | null {
  const id = str(value);
  if (id.length > MOST_ID)
    throw new Unreadable(422, `An "id" has up to ${MOST_ID} characters.`);
  return id || null;
}

const labelsIn = (value: unknown): string[] =>
  (Array.isArray(value) ? value : str(value).split(","))
    .map((one) => outsideLine(str(one), 100))
    .filter(Boolean)
    .slice(0, MOST_LABELS);

// ---- The forms ----

function ownForm(body: Values): Item {
  const title = outsideLine(str(body.title), TITLE_MAX);
  const comment = outsideText(str(body.comment), MOST_COMMENT);
  const id = idIn(body.id);
  const state = stateOf(body);
  if (!title && (id === null || (!comment && state === null)))
    throw new Unreadable(422, 'It needs a "title".');
  return {
    title: title || null,
    description: described(
      str(body.description) || str(body.text) || str(body.content),
      linkLine(body.link),
    ),
    id,
    state,
    comment: comment || null,
    priority: priorityIn(body.priority),
    labels: labelsIn(body.labels),
  };
}

/** Its first line is the title; nothing of the text is lost. */
function textForm(given: string): Item {
  // Slack writes a link as <address|name>.
  const text = given
    .replace(/<(https?:[^|<>\s]+)\|([^<>\n]+)>/g, "[$2]($1)")
    .trim();
  const end = text.indexOf("\n");
  const first = end < 0 ? text : text.slice(0, end).trimEnd();
  const words = outsideLine(
    first
      .slice(0, TITLE_WITHIN)
      .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
      .replace(/^\s*(?:#{1,6}\s+|>\s?)+/, "")
      .replace(/\*\*|__|~~|`/g, ""),
    TITLE_MAX,
  );
  if (!words) throw new Unreadable(422, "There is nothing in it.");
  const isWhole = words === first && words.length <= LONG_TITLE;
  return {
    title: cut(words, LONG_TITLE),
    description: described(isWhole ? text.slice(first.length) : text),
    id: null,
    state: null,
    comment: null,
    priority: null,
    labels: [],
  };
}

/** The words of a message whose text is empty: Discord's embeds, Slack's attachments. */
function cardText(body: Values): string {
  for (const cards of [body.embeds, body.attachments]) {
    const card: unknown = Array.isArray(cards) ? cards[0] : undefined;
    if (!isObject(card)) continue;
    const text = [
      str(card.title) || str(card.fallback),
      str(card.description) || str(card.text),
      str(card.url) || str(card.title_link),
    ]
      .filter(Boolean)
      .join("\n");
    if (text) return text;
  }
  return "";
}

/** One alert of the webhook of Prometheus' Alertmanager, version 4, or of Grafana. */
function alertForm(alert: Values): Item {
  const labels = isObject(alert.labels) ? alert.labels : {};
  const notes = isObject(alert.annotations) ? alert.annotations : {};
  const pairs = Object.entries(labels)
    .map(([name, value]) => [outsideLine(name, 100), str(value)] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const name = str(labels.alertname);
  const title =
    [name, str(notes.summary) || str(labels.instance)]
      .filter(Boolean)
      .join(": ") || "Alert";
  const link = linkLine(alert.panelURL) || linkLine(alert.generatorURL);
  const about = pairs
    .slice(0, 50)
    .map(([key, value]) => `- ${key}: ${outsideLine(value, 300)}`)
    .join("\n");
  return {
    title: outsideLine(title, LONG_TITLE),
    description: described(
      joined(str(notes.description) || str(notes.message), about),
      link,
    ),
    id:
      idIn(alert.fingerprint) ??
      createHash("sha256").update(JSON.stringify(pairs)).digest("hex"),
    state: str(alert.status).toLowerCase() === "resolved" ? "solved" : "open",
    comment: null,
    priority: priorityIn(labels.severity),
    labels: [],
  };
}

const isAlert = (value: unknown): value is Values =>
  isObject(value) && isObject(value.labels) && typeof value.status === "string";

function jsonForm(body: unknown): Item[] {
  if (!isObject(body))
    throw new Unreadable(422, 'It has to be one JSON object with a "title".');
  // Our own news (18 "Webhook bodies"), brought back by whatever got them.
  if (isObject(body.workspace) && str(body.event) && str(body.delivery))
    throw new Unreadable(
      422,
      "This is Issueyard's own news. It would go round in circles.",
    );
  if (Array.isArray(body.alerts) && body.alerts.every(isAlert)) {
    const { alerts } = body;
    if (alerts.length === 0 || alerts.length > MOST_ALERTS)
      throw new Unreadable(
        422,
        `Between 1 and ${MOST_ALERTS} alerts can come at once.`,
      );
    return alerts.map(alertForm);
  }
  if (str(body.title)) return [ownForm(body)];
  const text = str(body.text) || str(body.content) || cardText(body);
  if (text) {
    const item = textForm(text);
    const comment = outsideText(str(body.comment), MOST_COMMENT);
    const link = linkLine(body.link);
    return [
      {
        ...item,
        description: link
          ? described(item.description, link)
          : item.description,
        id: idIn(body.id),
        state: stateOf(body),
        comment: comment || null,
        priority: priorityIn(body.priority),
        labels: labelsIn(body.labels),
      },
    ];
  }
  if (str(body.id)) return [ownForm(body)];
  throw new Unreadable(422, 'It needs a "title", or a "text".');
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Unreadable(400, "This isn't valid JSON.");
  }
}

/** What `body` says, by what it looks like more than by what it calls itself. */
export function read(body: string, contentType = ""): Item[] {
  const type = contentType.split(";")[0].trim().toLowerCase();
  if (type.startsWith("multipart/"))
    throw new Unreadable(415, "Send JSON or plain text; files can't be taken.");
  const text = body.replace(/^\uFEFF/, "").trim();
  if (!text) throw new Unreadable(422, "There is nothing in it.");
  if (type === "application/json" || type.endsWith("+json"))
    return jsonForm(parsed(text));
  if (type === "application/x-www-form-urlencoded") {
    // What curl calls everything it isn't told about, JSON and text too.
    const fields = Object.fromEntries(new URLSearchParams(text));
    if (fields.payload) return jsonForm(parsed(fields.payload));
    if (
      ["title", "text", "content"].some((name) => fields[name]) ||
      (fields.id && (fields.state || fields.comment))
    )
      return jsonForm(fields);
  }
  if (text.startsWith("{")) {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return [textForm(text)];
    }
    return jsonForm(value);
  }
  return [textForm(text)];
}
