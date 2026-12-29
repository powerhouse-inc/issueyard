import type { ProcessorFactoryBuilder } from "@powerhousedao/reactor-browser";
import { browserFactoryBuilders } from "./in-browser.js";
import { saveSyncedBuilder } from "./save-synced.js";

export const processorFactoryBuilders: ProcessorFactoryBuilder[] = [
  saveSyncedBuilder,
  ...browserFactoryBuilders,
];
