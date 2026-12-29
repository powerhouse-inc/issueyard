// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Project } from "document-models/project";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ProjectAction, ProjectDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { apply, documentStore, project } from "../testing/documents.js";
import { LabelPicker } from "./label-picker.js";

const dispatch = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("../../lib/reactor.js", async (original) => ({
  ...(await original<object>()),
  useDispatch: (document: unknown) => [document, dispatch.current],
}));

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(cleanup);

const label = (name: string, color = "#ef4444") =>
  Project.actions.createLabel({
    id: `id-${name}`,
    name,
    color,
    at: "2026-12-01T10:00:00.000Z",
  });

async function open(names: string[], canCreate = true) {
  const store = documentStore<ProjectDocument, ProjectAction>(
    Project,
    apply(
      Project,
      project({ key: "IY" }),
      names.map((name) => label(name)),
    ),
  );
  let refresh = () => undefined as void;
  dispatch.current = (...args: Parameters<typeof store.dispatch>) => {
    store.dispatch(...args);
    refresh();
  };
  const picked: string[] = [];
  function Host() {
    const [, setTick] = useState(0);
    refresh = () => setTick((n) => n + 1);
    return (
      <LabelPicker
        project={store.document}
        selected={picked}
        canCreate={canCreate}
        onPick={(id) => picked.push(id)}
        trigger={<button type="button">labels</button>}
      />
    );
  }
  render(<Host />);
  await userEvent.click(screen.getByRole("button", { name: "labels" }));
  const labels = () => store.document.state.global.labels;
  return { labels, picked, box: screen.getByRole("combobox") };
}

const create = (name: string) => t("issue.labels.create", { name });

describe("picking labels", () => {
  it("makes the label that was typed with Enter, picks it, and gives it a color of its own", async () => {
    const { labels, picked, box } = await open(["bug"]);
    await userEvent.type(box, "docs{Enter}");
    expect(labels().map((l) => l.name)).toEqual(["bug", "docs"]);
    expect(labels()[1].color).not.toBe(labels()[0].color);
    expect(picked).toEqual([labels()[1].id]);
  });

  it("offers to make a label whose name is only part of another", async () => {
    const { labels, box } = await open(["debugger"]);
    await userEvent.type(box, "bug");
    expect(screen.getByRole("option", { name: "debugger" })).toBeTruthy();
    await userEvent.click(screen.getByRole("option", { name: create("bug") }));
    expect(labels().map((l) => l.name)).toEqual(["debugger", "bug"]);
  });

  it("takes the label that is there, whatever the case, and offers no second one", async () => {
    const { labels, picked, box } = await open(["Bug"]);
    await userEvent.type(box, "bug");
    expect(screen.queryByRole("option", { name: create("bug") })).toBeNull();
    await userEvent.keyboard("{Enter}");
    expect(labels()).toHaveLength(1);
    expect(picked).toEqual(["id-Bug"]);
  });

  it("starts a project without labels with the usual three", async () => {
    const { labels } = await open([]);
    expect(screen.getByText(t("issue.labels.first"))).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: t("issue.labels.starters") }),
    );
    expect(labels().map((l) => l.name)).toEqual([
      "Bug",
      "Feature",
      "Improvement",
    ]);
    expect(screen.getAllByRole("option")).toHaveLength(3);
  });

  it("tells who can make labels to somebody who can't", async () => {
    const { box } = await open([], false);
    expect(screen.getByText(t("issue.labels.noneAskAdmin"))).toBeTruthy();
    await userEvent.type(box, "bug");
    expect(screen.queryByRole("option")).toBeNull();
    cleanup();
    const second = await open(["api"], false);
    await userEvent.type(second.box, "bug");
    expect(screen.getByText(t("issue.labels.askAdmin"))).toBeTruthy();
  });
});
