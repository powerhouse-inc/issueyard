// Every state of the box that takes files (05 "Attachments"), one below the
// other, to look at or to take pictures of: render it with the app's styles.
import { useEffect, useState } from "react";
import { AttachmentBox } from "../issue/attachment-box.js";
import { takesFiles } from "../issue/file-drop.js";
import { setTrayForTests, type Tray, type Upload } from "../issue/uploads.js";

const MB = 1024 * 1024;
const PICTURE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 96"><rect width="160" height="96" fill="#7aa5d8"/><circle cx="120" cy="26" r="12" fill="#ffe08a"/><path d="M0 96 50 40 84 74 112 52 160 96Z" fill="#3f6b4f"/></svg>',
)}`;

const upload = (
  name: string,
  type: string,
  size: number,
  more: Partial<Upload>,
): Upload => ({
  key: name,
  name,
  type,
  size,
  previewUrl: type.startsWith("image/") ? PICTURE : null,
  status: "waits",
  progress: 0,
  ...more,
});

const film = {
  chosen: "small",
  sizes: ["hd", "small", "smallest", "original"],
  about: { hd: 31 * MB, small: 14 * MB, smallest: 6 * MB },
} as const satisfies Partial<Upload>;

export const BOX_STATES: Record<string, Tray> = {
  "At rest": { uploads: [], left: 0 },
  "Five files": {
    left: 1,
    uploads: [
      upload("The new board on a phone.png", "image/png", 0.4 * MB, {
        status: "done",
        was: 4.2 * MB,
      }),
      upload("walkthrough.mp4", "video/mp4", 42 * MB, {
        ...film,
        status: "making",
        progress: 0.35,
        left: 74,
        sizes: [...film.sizes],
      }),
      upload("Quarterly report.pdf", "application/pdf", 6.8 * MB, {
        status: "uploading",
        progress: 0.62,
      }),
      upload("numbers.xlsx", "", 0.2 * MB, {}),
      upload("logs-of-the-whole-week.zip", "application/zip", 18 * MB, {}),
    ],
  },
  "A failure": {
    left: 0,
    uploads: [
      upload("screen.png", "image/png", 0.3 * MB, {
        status: "error",
        error:
          "We couldn't upload this file. Check your connection and try again.",
        canRetry: true,
      }),
      upload("backup.zip", "application/zip", 61 * MB, {
        status: "error",
        error: "61 MB is too large. The most is 50 MB for a file.",
      }),
    ],
  },
  "Asks first": {
    left: 0,
    uploads: [upload("IMG_2041.tif", "", 9 * MB, { status: "asks" })],
  },
  "No room": { left: 0, uploads: [], leftOut: ["a.png", "b.png"] },
};

const drag = () => {
  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(new File(["x"], "a.png", { type: "image/png" }));
  // Not every browser lets a script say what is dragged.
  if (!dataTransfer.types.includes("Files"))
    Object.defineProperty(dataTransfer, "types", { value: ["Files"] });
  const event = new Event("dragover", { cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  window.dispatchEvent(event);
};

function State(props: { name: string; tray: Tray; isOffline?: boolean }) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const documentId = `state:${props.name}`;
  const onFiles = props.isOffline ? undefined : () => undefined;
  useEffect(() => {
    setTrayForTests(documentId, props.tray);
    return () => setTrayForTests(documentId, { uploads: [], left: 0 });
  }, [documentId, props.tray]);
  return (
    <section
      ref={setRoot}
      aria-label={props.name}
      className="relative flex min-h-36 flex-col gap-2"
      {...takesFiles(onFiles)}
    >
      <h2 className="text-xs text-muted-foreground">{props.name}</h2>
      <AttachmentBox documentId={documentId} onFiles={onFiles} root={root} />
    </section>
  );
}

const NOTHING: Tray = { uploads: [], left: 0 };

/** With `isDragging`, files are over the window for as long as it shows. */
export function AttachmentBoxStates(props: { isDragging?: boolean }) {
  const { isDragging } = props;
  useEffect(() => {
    if (!isDragging) return;
    drag();
    const again = setInterval(drag, 300);
    return () => clearInterval(again);
  }, [isDragging]);
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-8 bg-background p-4 text-foreground">
      {Object.entries(BOX_STATES).map(([name, tray]) => (
        <State key={name} name={name} tray={tray} />
      ))}
      <State name="Offline" tray={NOTHING} isOffline />
    </div>
  );
}
