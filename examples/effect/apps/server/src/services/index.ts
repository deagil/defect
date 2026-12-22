import { Invoices } from "./invoices.js";

/**
 * Every service of the app, merged into one layer. With more than one, use
 * `Layer.mergeAll(Invoices.layer, …)`. The server does not compile while one that an action or
 * workflow uses is missing here.
 */
export const ServicesLive = Invoices.layer;
