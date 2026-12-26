// Connect's worker registers the models of the project's document-models
// bundle beside its own built-in ones, which lack powerhouse/reactor-group
// on 6.3.0-dev.17. A workspace's rosters are group documents, so the bundle
// must carry the group model; codegen rewrites the barrel and can drop it.
import { expect, it } from "vitest";
import { documentModels } from "../../document-models/document-models.js";
import * as bundle from "../../document-models/index.js";

it("ships the group model in the project's document-models bundle", () => {
  const types = Object.values(bundle).flatMap((value) => {
    const id = (value as { documentModel?: { global?: { id?: unknown } } })
      ?.documentModel?.global?.id;
    return typeof id === "string" ? [id] : [];
  });
  expect(types).toContain("powerhouse/reactor-group");
  expect(types).toContain("issueyard/workspace");
});

// A Connect whose reactor runs in the tab (a stock Connect that loads the
// package) registers `documentModels`, the package's list, and not the
// bundle. So the list must hold what the bundle does.
it("lists every model version of the bundle in the package's documentModels", () => {
  const key = (value: unknown) => {
    const module = value as {
      documentModel?: { global?: { id?: unknown } };
      version?: number;
    };
    const id = module?.documentModel?.global?.id;
    return typeof id === "string" ? `${id}@${module.version ?? 1}` : undefined;
  };
  const inBundle = Object.values(bundle).flatMap((value) => key(value) ?? []);
  const listed = documentModels.map((module) => key(module));
  expect(inBundle.length).toBeGreaterThan(8);
  expect(new Set(listed).size).toBe(listed.length);
  expect([...listed].sort()).toEqual([...new Set(inBundle)].sort());
});
