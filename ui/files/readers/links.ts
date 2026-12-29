/**
 * Where a link in a file may lead: to a web page or a mail address, and to
 * a heading of the same text. Everything else, such as
 * `javascript:` or a path on the sender's computer, stays plain text.
 */
export function safeLink(link: string | null | undefined): string | null {
  const to = link?.trim();
  if (!to) return null;
  if (/^#[^\s]/.test(to)) return to;
  if (!/^(https?:\/\/|mailto:)/i.test(to)) return null;
  try {
    const { protocol, href } = new URL(to);
    return /^(https?|mailto):$/.test(protocol) ? href : null;
  } catch {
    return null;
  }
}
