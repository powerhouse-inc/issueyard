import { describe, expect, it } from "vitest";
import { issue, project } from "../testing/documents.js";
import { similarIssues } from "./similar.js";

const iy = project({ key: "IY" });
const titled = (title: string) => issue({ projectId: iy.header.id, title });
const found = (title: string, others: string[], closed: string[] = []) =>
  similarIssues(
    title,
    others.map((other) => titled(other)),
    (one) => closed.includes(one.state.global.title),
  ).map((one) => one.state.global.title);

describe("issues that a new title repeats", () => {
  it("finds the same thing in other words, endings and order", () => {
    expect(
      found("Exporting a PDF fails", [
        "PDF export fails for long invoices",
        "Export PDF does not work",
        "PDF export failed",
        "The sidebar jumps",
      ]),
    ).toEqual([
      "PDF export failed",
      "Export PDF does not work",
      "PDF export fails for long invoices",
    ]);
  });

  it("stays quiet for a word or two in common", () => {
    expect(found("Export", ["Export PDF does not work"])).toEqual([]);
    expect(
      found("Use Bun for the build", ["Use the new logo", "Build a page"]),
    ).toEqual([]);
    expect(found("Do not use the", ["Do not use the"])).toEqual([]);
    expect(found("", ["Export"])).toEqual([]);
  });

  it("takes a title of one word only for the same one", () => {
    expect(found("Search", ["Search", "Search is slow"])).toEqual(["Search"]);
  });

  it("puts open issues before closed ones and leaves archived ones out", () => {
    expect(
      found(
        "Search is slow",
        ["Search is slow", "Search gets slow on phones"],
        ["Search is slow"],
      ),
    ).toEqual(["Search gets slow on phones", "Search is slow"]);
    const archived = titled("Search is slow");
    archived.state.global.archivedAt = "2026-12-01T00:00:00.000Z";
    expect(similarIssues("Search is slow", [archived], () => false)).toEqual(
      [],
    );
  });
});
