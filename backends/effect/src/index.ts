import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { Layer } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { appLayer } from "./server.js";

const { routes, server } = await appLayer();
const runtime = process.env.DSTACK_RUNTIME === "node" ? "node" : "bun";
const main = Layer.launch(Layer.provide(Layer.provide(HttpRouter.serve(routes), HttpRouter.layer), server));
if (runtime === "node") {
  NodeRuntime.runMain()(main);
} else {
  BunRuntime.runMain()(main);
}
