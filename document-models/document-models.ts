/**
 * WARNING: DO NOT EDIT
 * This file is auto-generated and updated by codegen
 */
import * as codeFirstSource0 from "./account/index.js";
import * as codeFirstSource1 from "./dashboard/index.js";
import * as codeFirstSource2 from "./initiative/index.js";
import * as codeFirstSource3 from "./plan/index.js";
import * as codeFirstSource4 from "./project/index.js";
import * as codeFirstSource5 from "./issue/index.js";
import * as codeFirstSource6 from "./view/index.js";
import * as codeFirstSource7 from "./workspace/index.js";

// Not codegen's: keep this import and the group model below when codegen
// rewrites the file. A Connect whose reactor runs in the tab registers the
// models of this list and nothing else, and a workspace's rosters are group
// documents (document-models/index.ts ships the same model to a worker).
import { ReactorGroupV1 } from "@powerhousedao/reactor-group";
import type { DocumentModelModule } from "document-model";

// Typed as a plain module: the group package doesn't export the types its
// own module type names, so the list couldn't be declared with them.
const reactorGroup = ReactorGroupV1 as unknown as DocumentModelModule;

// Every version of every model: a document is created at its released
// version and upgraded later, so a reactor that holds only the latest one
// can't replay it (tests/sync/connect-models.test.ts).
export const documentModels = [
  codeFirstSource0.AccountV1,
  codeFirstSource0.AccountV2,
  codeFirstSource0.AccountV3,
  codeFirstSource1.Dashboard,
  codeFirstSource2.Initiative,
  codeFirstSource3.Plan,
  codeFirstSource4.Project,
  codeFirstSource5.IssueV1,
  codeFirstSource5.IssueV2,
  codeFirstSource6.View,
  codeFirstSource7.Workspace,
  reactorGroup,
] as const;
