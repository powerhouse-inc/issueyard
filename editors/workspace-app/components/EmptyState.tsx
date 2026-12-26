import { useNodesInSelectedDriveOrFolder } from "@powerhousedao/reactor-browser";
import { t } from "../../../ui/strings/index.js";

/** Shows a message when the selected drive or folder is empty */
export function EmptyState() {
  const nodes = useNodesInSelectedDriveOrFolder();
  const hasNodes = nodes.length > 0;
  if (hasNodes) return null;

  return (
    <div className="py-12 text-center text-muted-foreground">
      <p className="text-lg">{t("embedded.folderEmpty")}</p>
      <p className="mt-2 text-sm">{t("embedded.folderEmptyHint")}</p>
    </div>
  );
}
