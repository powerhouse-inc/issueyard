/** What this folder needs to know of an attached file. */
export type Attachment = {
  ref: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
};
