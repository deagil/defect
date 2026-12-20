import { Layer } from "effect";
import { ClusterWorkflowEngine, SingleRunner } from "effect/cluster";
import { Digest } from "effect/crypto";

/**
 * Runs workflows and schedules, with their state in Postgres. A restarted process picks up
 * unfinished runs. This is a single-process engine: run one instance of the app, or replace
 * SingleRunner with a multi-runner layer.
 */
export const workflowEngineLayer = ClusterWorkflowEngine.layer.pipe(
  Layer.provideMerge(SingleRunner.layer()),
  Layer.provide(Digest.layerWebCrypto),
);
