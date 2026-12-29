import { describe, expect, it } from "vitest";
import { matchWords } from "./match-words.js";

const ID = "H3-TdeVdnnMEE2sxBYaTiHB6DnFGxZORDkfYK4SuKIo";
const score = (search: string, ...keywords: string[]) =>
  matchWords(`API ${ID}`, search, keywords);

describe("what a searchable list finds", () => {
  it("finds words of the name, in any order and case, without accents", () => {
    expect(score("export pdf", "PDF export fails")).toBeGreaterThan(0);
    expect(score("cafe", "Café menu")).toBeGreaterThan(0);
    expect(score("", "API")).toBeGreaterThan(0);
  });

  it("finds nothing by the id or by scattered letters", () => {
    expect(score("bio", "API")).toBe(0);
    expect(score("bg", "Bug")).toBe(0);
    expect(score("api export", "API")).toBe(0);
  });

  it("puts what starts with the text first", () => {
    const [start, word, inside] = ["Bug", "Old bug", "Debug"].map((name) =>
      score("bug", name),
    );
    expect(start).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(inside);
  });
});
