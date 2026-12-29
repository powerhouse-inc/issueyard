// @vitest-environment happy-dom
// Files in a plain text field, which are up long after they were dropped.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState } from "react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { t } from "../../strings/index.js";
import { movedSpot, placeInText, useLateFiles } from "./late-text.js";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("a place in the text", () => {
  it("moves with what is typed before it, and stays for what comes after", () => {
    expect(movedSpot(3, "abcdef", "abcdef more")).toBe(3);
    expect(movedSpot(3, "abcdef", "so abcdef")).toBe(6);
    expect(movedSpot(6, "abcdef", "abcf")).toBe(4);
  });
  it("is gone with the text around it", () => {
    expect(movedSpot(3, "abcdef", "af")).toBeNull();
  });
});

describe("a file's Markdown", () => {
  const put = (text: string, spot: number | null) =>
    placeInText(text, spot, "[a](b)").text;
  it("goes on a line of its own after the paragraph", () => {
    expect(put("One\ntwo.\n\nThree.", 1)).toBe("One\ntwo.\n\n[a](b)\n\nThree.");
    expect(put("One.\n\nThree.\n", 7)).toBe("One.\n\nThree.\n\n[a](b)\n");
    expect(put("One.", 2)).toBe("One.\n\n[a](b)");
  });
  it("goes at the end when its paragraph is gone", () => {
    expect(put("One.\n\nThree.", null)).toBe("One.\n\nThree.\n\n[a](b)");
    expect(put("", null)).toBe("[a](b)");
    expect(put("", 0)).toBe("[a](b)\n\n");
  });
  it("goes before an empty line that somebody is on", () => {
    const { text, caret } = placeInText("One.\n\n\n\nTwo.", 6, "[a](b)");
    expect(text).toBe("One.\n\n[a](b)\n\n\n\nTwo.");
    expect(caret(6)).toBe(14);
  });
  it("never goes into a block of code", () => {
    const code = "```\na\n\nb\n```";
    expect(put(`${code}\n\nTwo.`, 5)).toBe(`${code}\n\n[a](b)\n\nTwo.`);
  });
});

describe("a text field", () => {
  const ends = new Map<string, (markdown: string[]) => void>();
  const onFiles = ([file]: File[]) =>
    new Promise<string[]>((resolve) => ends.set(file.name, resolve));
  function Field({ start, max = 1000 }: { start: string; max?: number }) {
    const [value, onText] = useState(start);
    const { take } = useLateFiles({ value, onText, onFiles, maxLength: max });
    return (
      <textarea
        value={value}
        onChange={(event) => onText(event.target.value)}
        onDrop={(event) =>
          take([...event.dataTransfer.files], event.currentTarget)
        }
      />
    );
  }
  const open = (start: string, max?: number) => {
    render(<Field start={start} max={max} />);
    return screen.getByRole<HTMLTextAreaElement>("textbox");
  };
  const drop = (field: HTMLElement, ...names: string[]) => {
    const dataTransfer = new DataTransfer();
    for (const name of names) dataTransfer.items.add(new File(["x"], name));
    fireEvent.drop(field, { dataTransfer });
  };
  const end = (name: string, markdown = [`[${name}](x)`]) =>
    act(async () => {
      ends.get(name)!(markdown);
      await Promise.resolve();
    });

  it("leaves the caret where somebody writes, also below the file", async () => {
    const field = open("One.\n\nTwo.");
    field.focus();
    field.setSelectionRange(2, 2);
    drop(field, "a.txt");
    fireEvent.change(field, { target: { value: "One.\n\nTwo. More" } });
    field.setSelectionRange(12, 12);
    await end("a.txt");
    expect(field.value).toBe("One.\n\n[a.txt](x)\n\nTwo. More");
    expect(field.value.slice(0, field.selectionStart)).toBe(
      "One.\n\n[a.txt](x)\n\nTwo. M",
    );
  });

  it("keeps the order of files dropped together, and leaves one out that was removed", async () => {
    const field = open("One.\n\nTwo.");
    field.setSelectionRange(4, 4);
    drop(field, "a.txt", "b.txt", "c.txt");
    await end("c.txt");
    await end("b.txt", []);
    await end("a.txt");
    expect(field.value).toBe("One.\n\n[a.txt](x)\n\n[c.txt](x)\n\nTwo.");
  });

  it("says so when the text is too long for it", async () => {
    const field = open("One.", 8);
    drop(field, "a.txt");
    await end("a.txt");
    expect(field.value).toBe("One.");
    expect(toast.error).toHaveBeenCalledWith(
      t("uploads.textFull", { name: "a.txt" }),
    );
  });
});
