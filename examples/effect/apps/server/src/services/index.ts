import { Layer } from "effect";
// defect:feature storage
import { Files } from "./files.js";
// defect:end storage
import { Invoices } from "./invoices.js";

/**
 * Every service of the app, merged into one layer. A
 * service holds logic that several actions or workflows share. The server does not compile while one that
 * they use is missing here.
 */
export const ServicesLive = Layer.mergeAll(
  // defect:feature storage
  Files.layer,
  // defect:end storage
  Invoices.layer,
);
