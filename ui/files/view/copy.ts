/** Copies what a file shows. */
import { toast } from "sonner";
import { t } from "../../strings/index.js";

const tell = (copied: Promise<unknown>) =>
  void copied.then(
    () => toast(t("files.copied")),
    () => toast.error(t("files.copyFailed")),
  );

export const copyText = (text: () => Promise<string>) =>
  tell(text().then((all) => navigator.clipboard.writeText(all)));

export const canCopyPicture = () =>
  typeof ClipboardItem !== "undefined" && "write" in navigator.clipboard;

/** As a PNG, the one kind that every browser lets a page copy. */
export function copyPicture(image: HTMLImageElement) {
  const png = new Promise<Blob>((resolve, reject) => {
    const canvas = document.createElement("canvas");
    // A drawing without a size of its own is copied as large as it shows.
    canvas.width = image.naturalWidth || image.width;
    canvas.height = image.naturalHeight || image.height;
    canvas
      .getContext("2d")
      ?.drawImage(image, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Not drawn"))),
      "image/png",
    );
  });
  // Safari wants the copy to begin within the click, before the PNG is there.
  tell(navigator.clipboard.write([new ClipboardItem({ "image/png": png })]));
}
