/**
 * Files in Write mode. A file may be up only minutes after it was dropped,
 * so its Markdown never lands where someone is writing by then: it gets a
 * block of its own after the one the file was dropped in, or at the end when
 * that one is gone. The places are kept through every edit by a plugin.
 */
import { Extension, type Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { parseMarkdown } from "./source.js";

/** A place in the text, or right after another file's block (`isExact`). */
type Spot = { at: number; isExact?: boolean };
type Spots = ReadonlyMap<object, Spot>;

const spotsKey = new PluginKey<Spots>("lateFiles");

export const LateFiles = Extension.create({
  name: "lateFiles",
  addProseMirrorPlugins: () => [
    new Plugin<Spots>({
      key: spotsKey,
      state: {
        init: () => new Map<object, Spot>(),
        apply(tr, spots) {
          const set = tr.getMeta(spotsKey) as Spots | undefined;
          if (set) return set;
          if (!tr.docChanged || spots.size === 0) return spots;
          const moved = new Map<object, Spot>();
          for (const [file, spot] of spots) {
            const { pos, deletedAcross } = tr.mapping.mapResult(spot.at, -1);
            if (!deletedAcross) moved.set(file, { ...spot, at: pos });
          }
          return moved;
        },
      },
    }),
  ],
});

const spotsOf = (state: EditorState): Spots =>
  spotsKey.getState(state) ?? new Map<object, Spot>();

const topIndex = (doc: PMNode, at: number) =>
  doc.resolve(Math.min(at, doc.content.size)).index(0);

/** Where the text was opened anew, as after a remote change: the places go to the same blocks. */
export function keepSpots(before: EditorState, next: EditorState) {
  const spots = spotsOf(before);
  if (spots.size === 0) return next;
  const starts: number[] = [];
  next.doc.forEach((_, offset) => starts.push(offset));
  const kept = new Map<object, Spot>();
  for (const [file, spot] of spots) {
    if (spot.isExact) continue;
    const index = topIndex(before.doc, spot.at);
    const block = before.doc.maybeChild(index);
    const same = starts
      .map((_, i) => i)
      .filter((i) => block && next.doc.child(i).eq(block))
      .sort((a, b) => Math.abs(a - index) - Math.abs(b - index));
    if (same.length > 0) kept.set(file, { at: starts[same[0]] + 1 });
  }
  return next.apply(next.tr.setMeta(spotsKey, kept));
}

/** Puts blocks at a file's place; the caret stays where it is. */
function place(editor: Editor, files: File[], index: number, text: string) {
  const { state } = editor;
  const spots = new Map(spotsOf(state));
  const spot = spots.get(files[index]);
  spots.delete(files[index]);
  let at = spot?.at ?? state.doc.content.size;
  if (!spot?.isExact) {
    const $at = state.doc.resolve(at);
    const block = spot
      ? state.doc.maybeChild($at.index(0))
      : state.doc.lastChild;
    const start = spot && $at.depth > 0 ? $at.before(1) : at;
    const end = spot ? start + (block?.nodeSize ?? 0) : at;
    // An empty line keeps the caret: the file goes before it.
    const isEmpty = block?.isTextblock === true && block.content.size === 0;
    at = isEmpty ? end - block.nodeSize : end;
  }
  const tr = state.tr.insert(at, parseMarkdown(text, editor.schema));
  const after = tr.mapping.map(at, 1);
  for (const [file, { at: old, isExact }] of spots)
    spots.set(file, { at: tr.mapping.map(old, -1), isExact });
  // The files keep their order, whichever is up first.
  for (const later of files.slice(index + 1))
    if (spots.has(later)) spots.set(later, { at: after, isExact: true });
  const { state: next } = state.applyTransaction(tr.setMeta(spotsKey, spots));
  if (next.doc.eq(state.doc)) return false;
  editor.view.dispatch(tr);
  return true;
}

/**
 * Hands `files` to `onFiles`, one by one, and puts in the Markdown of each
 * once it is up. `onLost` gets what has no editor any more, or no room.
 */
export function insertFiles(
  editor: Editor,
  files: File[],
  onFiles: ((files: File[]) => Promise<string[]>) | undefined,
  onLost: (markdown: string, name: string) => void,
): boolean {
  if (!onFiles || files.length === 0) return false;
  const { state, view } = editor;
  const spots = new Map(spotsOf(state));
  for (const file of files) spots.set(file, { at: state.selection.from });
  view.dispatch(state.tr.setMeta(spotsKey, spots));
  for (const [index, file] of files.entries())
    void onFiles([file]).then((markdown) => {
      if (markdown.length === 0) return;
      const text = markdown.join("\n\n");
      // It is destroyed only a moment after it left the page.
      const isGone = editor.isDestroyed || !editor.view.dom.isConnected;
      if (isGone || !place(editor, files, index, text)) onLost(text, file.name);
    });
  return true;
}
