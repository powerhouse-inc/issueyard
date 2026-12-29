// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { t } from "../strings/index.js";
import { ShortcutsDialog } from "./shortcuts-dialog.js";

afterEach(cleanup);

describe("ShortcutsDialog", () => {
  it("lists New project for B and includes Timeline, Calendar, and New initiative", () => {
    render(<ShortcutsDialog open onOpenChange={() => {}} />);
    expect(screen.getByText(t("shortcuts.newProject")).textContent).toBe(
      "New project",
    );
    expect(screen.getByText(t("shortcuts.timeline"))).toBeTruthy();
    expect(screen.getByText(t("shortcuts.calendar"))).toBeTruthy();
    expect(screen.getByText(t("shortcuts.newInitiative"))).toBeTruthy();
  });
});
