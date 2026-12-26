import type { ProcessorFactoryBuilder } from "@powerhousedao/reactor-browser";
import { browserFactoryBuilders } from "./in-browser.js";

export const processorFactoryBuilders: ProcessorFactoryBuilder[] = [
  ...browserFactoryBuilders,
];
