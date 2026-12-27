/**
 * What a model gave for a change, held to what the change takes. It may give
 * anything: what can't be read is refused in words, since a card that leaves
 * it out would look as if that was all. What says nothing is left out.
 */
import { Refusal, type Values } from "./agreement.js";
import { str } from "./tools.js";

type Shape = {
  type?: string;
  items?: Shape;
  properties?: Record<string, Shape>;
};

/** More than any list of a change holds; each has a limit of its own. */
const MOST_LISTED = 100;

const isObject = (value: unknown): value is Values =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const saysNothing = (value: unknown) =>
  value === null ||
  value === undefined ||
  (typeof value === "object" && Object.keys(value).length === 0);

function read(value: unknown, shape: Shape, name: string): unknown {
  if (saysNothing(value)) return undefined;
  switch (shape.type) {
    case "string":
      if (typeof value === "string" || typeof value === "number")
        return str(String(value));
      throw new Refusal(`“${name}” has to be a text.`);
    case "boolean":
      if (value === "" || value === "false") return false;
      if (value === "true" || typeof value === "boolean") return Boolean(value);
      throw new Refusal(`“${name}” has to be true or false.`);
    case "array":
      return listIn(value, shape.items ?? {}, name);
    default:
      return value;
  }
}

function listIn(value: unknown, shape: Shape, name: string): unknown[] {
  const { properties } = shape;
  if (!properties) {
    // One name alone is a list of one.
    const all = Array.isArray(value) ? value : [value];
    if (all.length > MOST_LISTED) throw tooMany(name);
    return all.map((one) => read(one, shape, name)).filter(Boolean);
  }
  if (!Array.isArray(value))
    throw new Refusal(`“${name}” has to be a list, also for a single one.`);
  if (value.length > MOST_LISTED) throw tooMany(name);
  return value.map((one: unknown) => {
    if (!isObject(one))
      throw new Refusal(
        `Each of “${name}” has to have: ${Object.keys(properties).join(", ")}.`,
      );
    return givenFor({ properties }, one);
  });
}

const tooMany = (name: string) =>
  new Refusal(
    `“${name}” has more than ${MOST_LISTED} at once. Do it in parts.`,
  );

/** What was given of what a change takes. */
export function givenFor(parameters: object, args: unknown): Values {
  const { properties = {} } = parameters as Shape;
  const given = isObject(args) ? args : {};
  return Object.fromEntries(
    Object.entries(properties).flatMap(([name, shape]) => {
      const value = Object.hasOwn(given, name)
        ? read(given[name], shape, name)
        : undefined;
      return value === undefined ? [] : [[name, value]];
    }),
  );
}
