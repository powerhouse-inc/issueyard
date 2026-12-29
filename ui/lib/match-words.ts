const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * How a searchable list matches: every word typed is somewhere in the item's
 * words. Ids aren't searched, and letters scattered over a name don't count,
 * as they do with cmdk's own filter: with it "bio" finds a label "API" by its
 * id. Items that start with the text come first.
 */
export function matchWords(
  _value: string,
  search: string,
  keywords: string[] = [],
): number {
  const text = plain(keywords.join(" "));
  const wanted = plain(search).split(/\s+/).filter(Boolean);
  if (!wanted.every((word) => text.includes(word))) return 0;
  const first = wanted.join(" ");
  if (text.startsWith(first)) return 1;
  return text.includes(` ${first}`) ? 0.8 : 0.5;
}
