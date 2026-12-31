import type { IssueDocument } from "../../lib/workspace.js";

/** Words that say nothing about what an issue is about. */
const EMPTY = new Set(
  "a an and are as at be but by can cannot could do does doesn don for from has have how i in into is isn it its let make more no not of on or our should so that the their them then there this to up use used we when where which while will with won work working works would you your".split(
    " ",
  ),
);

/** The words of a title that count, without endings: "Exports fail" is "export", "fail". */
export function wordsOf(title: string): Set<string> {
  const words = title
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu);
  const kept = (words ?? []).filter(
    (word) => word.length > 1 && !EMPTY.has(word),
  );
  return new Set(
    kept.map((word) =>
      word.length > 4 ? word.replace(/(ings?|ed|es|s)$/, "") : word,
    ),
  );
}

/** The part of both titles that they share, 0 to 1. */
export function likeness(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  const shared = [...a].filter((word) => b.has(word)).length;
  // One word in common says little, unless it is the whole title.
  if (shared < 2 && (a.size > 1 || b.size > 1)) return 0;
  return (2 * shared) / (a.size + b.size);
}

const ALIKE = 0.6;

/** Kept while an issue stays as it is: every letter of a new title is compared with all of them. */
const titleWords = new WeakMap<IssueDocument, Set<string>>();

function wordsIn(issue: IssueDocument): Set<string> {
  const known = titleWords.get(issue);
  if (known) return known;
  const words = wordsOf(issue.state.global.title);
  titleWords.set(issue, words);
  return words;
}

/**
 * Issues that a new title probably repeats, in every project, the likest
 * first and open ones before closed ones.
 */
export function similarIssues(
  title: string,
  issues: readonly IssueDocument[],
  isClosed: (issue: IssueDocument) => boolean,
): IssueDocument[] {
  const wanted = wordsOf(title);
  if (wanted.size === 0) return [];
  return issues
    .filter((issue) => !issue.state.global.archivedAt)
    .map((issue) => ({
      issue,
      closed: isClosed(issue),
      score: likeness(wanted, wordsIn(issue)),
    }))
    .filter(({ score }) => score >= ALIKE)
    .sort((a, b) => Number(a.closed) - Number(b.closed) || b.score - a.score)
    .map(({ issue }) => issue);
}
