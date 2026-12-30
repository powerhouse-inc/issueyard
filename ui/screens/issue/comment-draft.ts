/**
 * What somebody typed and hasn't sent yet: a comment, a reply or an edit of
 * one. It stays in this browser until it is sent or thrown away, so neither a
 * closed box nor a refused write loses it.
 */
import { useState } from "react";

const read = (key: string) => {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
};

const store = (key: string, text: string) => {
  try {
    if (text) localStorage.setItem(key, text);
    else localStorage.removeItem(key);
  } catch {
    // Without storage the draft lasts as long as the page.
  }
};

export type Draft = ReturnType<typeof useDraft>;

export function useDraft(kind: "comment" | "reply" | "edit", id: string) {
  const key = `issueyard:${kind}-draft:${id}`;
  const [text, setText] = useState(() => read(key));
  const keep = (next: string) => {
    setText(next);
    store(key, next);
  };
  /**
   * Empties the field at once, so that a second click sends nothing. The text
   * comes back when the write fails; `write` says why itself.
   */
  const send = async (body: string, write: () => Promise<void>) => {
    store(key, body);
    setText("");
    try {
      await write();
      // Unless the next one is being written already.
      if (read(key) === body) store(key, "");
    } catch {
      setText((next) => next || body);
    }
  };
  return { text, keep, send };
}
