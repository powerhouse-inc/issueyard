/**
 * How Power Chat looks at an offer, a plan and an answer, copied from its
 * 1.18.5 (`subgraphs/power-chat-api/bots/assistants.ts`, `changes-tool.ts`
 * and `app-offers.ts`), since no package imports the other. What passes here
 * is taken there; copy it again when the agreement gets a new version.
 */
import type {
  Answer as AssistantAnswer,
  BotChange as AssistantChange,
  BotTool as AssistantTool,
  Offer,
  Plan as ChangePlan,
} from "../../../subgraphs/issueyard/bots/agreement.js";

type Assistant = Omit<Offer, "changes" | "clean"> &
  Partial<Pick<Offer, "changes" | "clean">>;

const MOST_TOOLS = 40;
const MOST_CHANGES = 20;
const MOST_LABEL = 60;
const MOST_CHANGE_ABOUT = 200;
const MOST_NAME = 60;
const MOST_ABOUT = 300;
const MOST_INSTRUCTIONS = 12_000;
const MOST_DESCRIPTION = 4_000;
const DEEPEST = 4;
const KINDS = new Set([
  "string",
  "integer",
  "number",
  "boolean",
  "array",
  "object",
]);

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isTexts = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((one) => typeof one === "string");
const line = (text: string, most: number) =>
  text
    .replace(/[\p{C}\s]+/gu, " ")
    .trim()
    .slice(0, most);

/**
 * The part of a JSON schema that every AI company takes. Anything else in one
 * could have a whole question refused.
 */
function plainSchema(given: unknown, depth = 0): Record<string, unknown> {
  if (!isObject(given) || depth > DEEPEST) return {};
  const { type, description, items, properties, required } = given;
  const plain: Record<string, unknown> = {};
  if (typeof type === "string" && KINDS.has(type)) plain.type = type;
  if (typeof description === "string") {
    plain.description = description.slice(0, MOST_DESCRIPTION);
  }
  if (isTexts(given.enum) && given.enum.length > 0) plain.enum = given.enum;
  for (const end of ["minimum", "maximum"]) {
    if (typeof given[end] === "number") plain[end] = given[end];
  }
  if (type === "array") plain.items = plainSchema(items, depth + 1);
  if (type === "object") {
    const own = Object.entries(isObject(properties) ? properties : {});
    plain.properties = Object.fromEntries(
      own.map(([name, inner]) => [name, plainSchema(inner, depth + 1)]),
    );
    plain.required = isTexts(required)
      ? required.filter((name) => own.some(([one]) => one === name))
      : [];
    plain.additionalProperties = false;
  }
  return plain;
}

/** What the AI is told of a tool or of a change; null if it isn't whole. */
function calledFrom({
  name,
  description,
  parameters,
}: Record<string, unknown>) {
  const isWhole =
    typeof name === "string" &&
    /^[a-z][a-z0-9_]{0,47}$/i.test(name) &&
    typeof description === "string" &&
    isObject(parameters) &&
    parameters.type === "object";
  return isWhole
    ? {
        name,
        description: description.slice(0, MOST_DESCRIPTION),
        parameters: plainSchema(parameters),
      }
    : null;
}

function toolFrom(given: unknown): AssistantTool | null {
  if (!isObject(given)) return null;
  const { reads, run } = given;
  const called = calledFrom(given);
  if (!called || reads !== true || typeof run !== "function") return null;
  return {
    ...called,
    reads,
    run: (args, ctx) => (given as AssistantTool).run(args, ctx),
  };
}

function changeFrom(given: unknown): AssistantChange | null {
  if (!isObject(given)) return null;
  const { label, about, careful, plan, run } = given;
  const called = calledFrom(given);
  const isWhole =
    called !== null &&
    typeof label === "string" &&
    line(label, MOST_LABEL) !== "" &&
    typeof about === "string" &&
    // Not said is not "no": much may depend on it.
    typeof careful === "boolean" &&
    typeof plan === "function" &&
    typeof run === "function";
  if (!isWhole) return null;
  const change = given as AssistantChange;
  return {
    ...called,
    label: line(label, MOST_LABEL),
    about: line(about, MOST_CHANGE_ABOUT),
    careful,
    plan: (args, ctx) => change.plan(args, ctx),
    run: (todo, ctx) => change.run(todo, ctx),
  };
}

/**
 * All that an app lets bots change, or nothing of it when there is anything
 * wrong with one. What it lets them read is another matter.
 */
function changesFrom(
  given: unknown,
  taken: readonly string[],
): AssistantChange[] {
  if (!Array.isArray(given) || given.length > MOST_CHANGES) return [];
  const whole = given.map(changeFrom).filter((change) => change !== null);
  const names = [...taken, ...whole.map((change) => change.name)];
  const isWhole =
    whole.length === given.length && new Set(names).size === names.length;
  return isWhole ? whole : [];
}

/** An offer as it may be used; null if there is anything wrong with it. */
export function assistantFrom(given: unknown): Assistant | null {
  if (!isObject(given) || given.version !== 1) return null;
  const { editors, types, name, about, instructions, tools, clean } = given;
  const isWhole =
    isTexts(editors) &&
    isTexts(types) &&
    typeof name === "string" &&
    line(name, MOST_NAME) !== "" &&
    typeof about === "string" &&
    typeof instructions === "string" &&
    Array.isArray(tools) &&
    tools.length <= MOST_TOOLS &&
    (clean === undefined || typeof clean === "function");
  if (!isWhole) return null;
  // One that writes, or can't be called, speaks against all of them.
  const whole = tools.map(toolFrom).filter((tool) => tool !== null);
  if (whole.length < tools.length) return null;
  const names = whole.map((tool) => tool.name);
  if (new Set(names).size < names.length) return null;
  return {
    version: 1,
    editors,
    types,
    name: line(name, MOST_NAME),
    about: line(about, MOST_ABOUT),
    instructions: instructions.trim().slice(0, MOST_INSTRUCTIONS),
    tools: whole,
    changes: changesFrom(given.changes, names),
    ...(clean
      ? { clean: (records, ctx) => (given as Assistant).clean!(records, ctx) }
      : {}),
  };
}

const MOST_TITLE = 120;
const MOST_LINE_LABEL = 120;
const MOST_LINES = 30;
const MOST_LINE = 2_000;
const MOST_TOUCHED = 200;
const MOST_BASIS = 20_000;
const MOST_TODO = 200_000;
const plain = (text: string) =>
  text.replace(/[\u202A-\u202E\u2066-\u2069]/g, "");
const isNothing = (value: unknown): value is null | undefined =>
  value === null || value === undefined;
const isText = (value: unknown, most: number): value is string =>
  typeof value === "string" && value.length <= most;

/** A plan as an app gave it, whole or not at all: nothing of it is cut. */
export function planFrom(given: unknown): ChangePlan {
  const { title, lines, touches, basis, todo } = isObject(given) ? given : {};
  const json = JSON.stringify(todo) as string | undefined;
  const isWhole =
    isText(title, MOST_TITLE) &&
    title.trim() !== "" &&
    Array.isArray(lines) &&
    lines.length <= MOST_LINES &&
    lines.every(
      (one) =>
        isObject(one) &&
        isText(one.label, MOST_LINE_LABEL) &&
        isText(one.after, MOST_LINE) &&
        (isNothing(one.before) || isText(one.before, MOST_LINE)),
    ) &&
    Array.isArray(touches) &&
    touches.length > 0 &&
    touches.length <= MOST_TOUCHED &&
    touches.every((id) => isText(id, 255) && id !== "") &&
    isText(basis, MOST_BASIS) &&
    basis !== "" &&
    json !== undefined &&
    json.length <= MOST_TODO;
  if (!isWhole) throw new Error("its plan has another shape");
  return {
    title: plain(title)
      .replace(/[\p{C}\s]+/gu, " ")
      .trim(),
    lines: (lines as ChangePlan["lines"]).map(({ label, before, after }) => ({
      label: plain(label),
      ...(isNothing(before) ? {} : { before: plain(before) }),
      after: plain(after),
    })),
    touches: [...new Set(touches as string[])],
    basis,
    todo: JSON.parse(json) as unknown,
  };
}

/** Whether two plans show and do the same to the same documents. */
export const isSamePlan = (a: ChangePlan, b: ChangePlan): boolean =>
  shownOf(a) === shownOf(b);
const shownOf = ({ title, lines, touches, basis }: ChangePlan) =>
  JSON.stringify([
    title,
    lines.map(({ label, before, after }) => [label, before ?? null, after]),
    [...touches].sort(),
    basis,
  ]);

const MOST_TEXT = 16_000;
const MOST_DOCUMENTS = 500;

/** What no bot is given, whatever an admin chose (`bots/known-apps.ts`). */
const NEVER_NAMED = /^issueyard\/(?:view|dashboard|account)$/;

/** An answer, if all that it names lies in the drive and is open there. */
export function answerFrom(
  given: unknown,
  lying: ReadonlyMap<string, string>,
  types: readonly string[] | null,
  /** Of what a change made, the card only leaves out what isn't open. */
  isMade = false,
): AssistantAnswer {
  const { text, documents, links } = isObject(given) ? given : {};
  const isWhole =
    typeof text === "string" &&
    Array.isArray(documents) &&
    documents.length <= MOST_DOCUMENTS &&
    documents.every(
      (one) =>
        isObject(one) &&
        typeof one.id === "string" &&
        one.id.length >= 8 &&
        typeof one.title === "string",
    );
  if (!isWhole) throw new Error("its answer has another shape");
  for (const { id } of documents as AssistantAnswer["documents"]) {
    const type = lying.get(id);
    const isOpen =
      type !== undefined &&
      !NEVER_NAMED.test(type) &&
      (types?.includes(type) ?? true);
    if (!isOpen && !isMade) throw new Error("it names what isn't open here");
  }
  return {
    text: text.slice(0, MOST_TEXT),
    documents: documents as AssistantAnswer["documents"],
    ...(Array.isArray(links) ? { links: linksFrom(links) } : {}),
  };
}

/** As a change's card takes them (`bots/changes.ts`). */
const linksFrom = (links: unknown[]) =>
  links
    .filter(
      (one): one is { label: string; at: string } =>
        isObject(one) &&
        typeof one.label === "string" &&
        typeof one.at === "string" &&
        /^[?#][!-~]{1,250}$/.test(one.at),
    )
    .slice(0, 3);
