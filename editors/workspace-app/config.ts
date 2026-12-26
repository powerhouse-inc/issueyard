import type { PHAppConfig } from "@powerhousedao/reactor-browser";

export const editorConfig: PHAppConfig = {
  isDragAndDropEnabled: false,
  allowedDocumentTypes: [
    "issueyard/workspace",
    "issueyard/project",
    "issueyard/issue",
    "issueyard/plan",
    "issueyard/view",
    "issueyard/initiative",
    "issueyard/dashboard",
  ],
};
