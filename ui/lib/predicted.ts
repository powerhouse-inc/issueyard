// What a document looks like once a change that is still on its way has
// arrived. The reducers are the ones that the Switchboard runs.
import { resolveDocumentModelModule } from "@powerhousedao/reactor-browser";
import {
  resolveBaseReducerVersion,
  type Action,
  type PHDocument,
  type Reducer,
} from "document-model";
import { documentModels } from "../../document-models/document-models.js";

type Signer = NonNullable<NonNullable<Action["context"]>["signer"]>;

function reducerOf(document: PHDocument): Reducer | undefined {
  const { version } = document.state.document;
  try {
    return resolveDocumentModelModule(
      documentModels,
      document.header.documentType,
      version,
    ).reducer as Reducer;
  } catch {
    // A drive, a roster, or a version that is newer than this app.
    return undefined;
  }
}

/**
 * `document` with `actions` applied by `signer`. An action the reducer refuses
 * changes nothing, but it counts: the Switchboard keeps it as well.
 */
export function predicted(
  document: PHDocument,
  actions: readonly Action[],
  signer: Pick<Signer, "user" | "app"> | undefined,
): PHDocument {
  const reducer = reducerOf(document);
  if (!reducer) return document;
  const revision = { ...document.header.revision };
  let now = document;
  for (const action of actions) {
    const { scope } = action;
    revision[scope] = (revision[scope] ?? 0) + 1;
    // Who may do what (`auth`) is for the Switchboard to say.
    if (scope !== "global") continue;
    const context = {
      ...action.context,
      // A reducer writes down who did it. The real signature comes later.
      signer: signer && { ...signer, signatures: [] },
    };
    try {
      const next = reducer(
        { ...now, operations: {} } as never,
        { ...action, context },
        undefined,
        // Without one the reducer throws. It only matters for undo and redo,
        // which Issueyard never sends.
        {
          protocolVersion:
            resolveBaseReducerVersion(now.header.protocolVersions) ?? 2,
        },
      );
      if (!next.operations[scope]?.at(-1)?.error) now = next;
    } catch {
      // The Switchboard says what is wrong with it.
    }
  }
  return {
    ...now,
    // The reducer counts from the operations, which aren't loaded here.
    header: { ...now.header, revision },
    operations: document.operations,
  };
}
