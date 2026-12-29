/** An attached Markdown file, rendered as descriptions are: with issue chips and the same sanitizer. */
import { memo } from "react";
import {
  Markdown,
  type MarkdownContext,
} from "../../screens/issue/markdown.js";

type LinkNode = { url?: string; children?: LinkNode[] };

/**
 * Empties the URLs that have no scheme, which the renderer shows as text: an
 * attachment has no folder, so `./other.md` would open a page of the app.
 */
const remarkNoRelativeLinks = () => (tree: LinkNode) => {
  const visit = (node: LinkNode) => {
    if (node.url && !/^[a-z][a-z0-9+.-]*:/i.test(node.url)) node.url = "";
    node.children?.forEach(visit);
  };
  visit(tree);
};

/**
 * A long file takes a tenth of a second to render, and the issue's screen
 * makes a new context each time it renders, so this compares what the
 * context holds.
 */
export const MarkdownFile = memo(
  function MarkdownFile(props: { text: string; context: MarkdownContext }) {
    return (
      <Markdown
        text={props.text}
        context={props.context}
        remarkPlugins={[remarkNoRelativeLinks]}
        className="mx-auto max-w-[800px] p-4 sm:p-6"
      />
    );
  },
  (was, is) =>
    was.text === is.text &&
    was.context.projects === is.context.projects &&
    was.context.issues === is.context.issues &&
    was.context.attachments === is.context.attachments &&
    was.context.members === is.context.members,
);
