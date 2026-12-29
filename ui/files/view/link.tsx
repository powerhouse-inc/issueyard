/** A link in a file. The readers let only web pages, mail addresses and places in the file through. */
import type { ReactNode } from "react";

export function FileLink({
  to,
  children,
}: {
  to: string;
  children: ReactNode;
}) {
  // A place in a Word file has no name on the page.
  if (to.startsWith("#")) return <span>{children}</span>;
  return (
    <a href={to} target="_blank" rel="noreferrer noopener" title={to}>
      {children}
    </a>
  );
}
