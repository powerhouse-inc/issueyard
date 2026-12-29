/** What is in a ZIP: folders to open, and files to look at or to download. */
import { memo, useMemo, useState } from "react";
import { closedAtFirst, rowsOf } from "../archive-rows.js";
import { formatBytes } from "../files.js";
import type { Archive, Entry } from "../readers/archive.js";
import { ChevronDown, Download, Folder, Lock, Search } from "lucide-react";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import { isShown, type ShownAttachment } from "./attachment.js";
import { KindIcon } from "./kinds.js";

const MOST_ROWS = 1000;
/** From so many files on, one can search for a name. */
const MANY = 12;

/** A file in an archive, which says of itself only its name and size. */
export const fileOf = ({ path, size }: Entry): ShownAttachment => ({
  ref: "",
  name: path.slice(path.lastIndexOf("/") + 1),
  mimeType: "",
  sizeBytes: size,
});

type Acts = {
  onOpen: (entry: Entry) => void;
  onDownload: (entry: Entry) => void;
};

export const ArchiveView = memo(function ArchiveView({
  shown: { entries, cut },
  onOpen,
  onDownload,
}: Acts & { shown: Archive }) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(
    () => new Set(closedAtFirst(entries)),
  );
  const [search, setSearch] = useState("");
  const rows = useMemo(
    () => rowsOf(entries, closed, search),
    [entries, closed, search],
  );
  const total = entries.reduce((sum, { size }) => sum + size, 0);
  const toggle = (path: string) => {
    const next = new Set(closed);
    if (!next.delete(path)) next.add(path);
    setClosed(next);
  };
  if (entries.length === 0)
    return (
      <p className="p-8 text-center text-sm text-muted-foreground">
        {t("files.archive.empty")}
      </p>
    );
  return (
    <div className="mx-auto max-w-[860px] p-3 pb-8">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-2 pb-3">
        <p className="flex-1 text-sm whitespace-nowrap text-muted-foreground">
          {t("files.archive.count", {
            count: entries.length,
            size: formatBytes(total),
          })}
        </p>
        {entries.length >= MANY && (
          <div className="relative max-md:w-full">
            <Search
              aria-hidden
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("files.archive.find")}
              aria-label={t("files.archive.find")}
              className="ps-9 max-md:h-11 md:w-60"
            />
          </div>
        )}
      </div>
      <ul>
        {rows.slice(0, MOST_ROWS).map((row) => (
          <li
            key={`${row.is} ${row.path}`}
            className="flex items-center rounded-md hover:bg-accent"
            style={{ paddingLeft: Math.min(row.depth, 8) * 18 }}
          >
            {row.is === "folder" ? (
              <button
                type="button"
                aria-expanded={row.open}
                onClick={() => toggle(row.path)}
                className="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 text-start text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <Folder
                  aria-hidden
                  className="size-4 shrink-0 text-file-archive"
                />
                <span className="min-w-0 truncate font-medium">{row.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {row.files}
                </span>
                <ChevronDown
                  aria-hidden
                  className={cn(
                    "size-4 shrink-0 text-muted-foreground",
                    !row.open && "-rotate-90",
                  )}
                />
              </button>
            ) : (
              <FileRow
                name={row.name}
                entry={row.entry}
                onOpen={onOpen}
                onDownload={onDownload}
              />
            )}
          </li>
        ))}
      </ul>
      {rows.length === 0 && (
        <p className="p-4 text-sm text-muted-foreground">
          {t("files.archive.none")}
        </p>
      )}
      {(cut || rows.length > MOST_ROWS) && (
        <p className="p-4 text-sm text-muted-foreground">
          {cut
            ? t("files.archive.cut")
            : t("files.archive.more", { count: rows.length - MOST_ROWS })}
        </p>
      )}
    </div>
  );
});

function FileRow({
  name,
  entry,
  onOpen,
  onDownload,
}: Acts & { name: string; entry: Entry }) {
  const file = fileOf(entry);
  return (
    <>
      <button
        type="button"
        disabled={entry.locked}
        title={entry.path}
        onClick={() =>
          entry.size > 0 && isShown(file) ? onOpen(entry) : onDownload(entry)
        }
        className="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 text-start text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:text-muted-foreground"
      >
        <KindIcon file={file} className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {entry.locked ? t("files.archive.locked") : formatBytes(entry.size)}
        </span>
      </button>
      {entry.locked ? (
        <Lock aria-hidden className="mx-3.5 size-4 text-muted-foreground" />
      ) : (
        <Button
          size="icon"
          variant="ghost"
          aria-label={t("issue.attachment.download", { name })}
          onClick={() => onDownload(entry)}
          className="size-11 shrink-0"
        >
          <Download aria-hidden />
        </Button>
      )}
    </>
  );
}
