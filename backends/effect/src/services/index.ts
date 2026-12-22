import { Layer } from "effect";

/**
 * Every service of the app, merged into one layer: `Layer.mergeAll(Invoices.layer, …)`. A service
 * holds logic that several actions or workflows share. The server does not compile while one that
 * they use is missing here.
 */
export const ServicesLive = Layer.empty;
