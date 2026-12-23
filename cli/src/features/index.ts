import { assistant } from "./assistant.js";
import { docs } from "./docs.js";
import { email } from "./email.js";
import type { Context, Feature } from "./feature.js";
import { mcp } from "./mcp.js";
import { otel } from "./otel.js";
import { passkeys } from "./passkeys.js";
import { shell } from "./shell.js";
import { storage } from "./storage.js";
import { web } from "./web.js";
import { workflows } from "./workflows.js";

export const features: Feature[] = [
  // In alphabetical order, one to a line, so that two new ones rarely touch the same lines.
  assistant,
  docs,
  email,
  mcp,
  otel,
  passkeys,
  shell,
  storage,
  web,
  workflows,
];

export function findFeature(name: string): Feature {
  const feature = features.find((candidate) => candidate.name === name);
  if (!feature) throw new Error(`Unknown feature ${name}. Features: ${features.map((f) => f.name).join(", ")}`);
  return feature;
}

/** Features of the server. The rest are in the web app, which is made after it. */
export const serverFeatures = (): Feature[] =>
  features.filter((feature) => feature.name !== "web" && !feature.template);

/** Features of the web app that have a part in the server too. The backend has that part, so a new app starts with it. */
export const sharedFeatures = (context: Context): Feature[] =>
  features.filter(
    (feature) => feature.template && feature.files(context).some(({ to }) => to.startsWith("apps/server/")),
  );

/** Every feature but the web app itself, which has a question and a flag of its own. */
export const optionalFeatures = (): Feature[] => features.filter((feature) => feature.name !== "web");

/** Whether an app with this web app, or none, can have the feature. */
export const worksWith = (feature: Feature, template: string): boolean =>
  feature.template === undefined || feature.template === template;

/** These features and all that they require, each after the ones it requires. */
export function withRequired(names: string[]): string[] {
  const ordered = new Set<string>();
  const visit = (name: string, from: string[]) => {
    if (from.includes(name)) throw new Error(`Features require each other: ${[...from, name].join(", ")}`);
    if (ordered.has(name)) return;
    for (const required of findFeature(name).requires ?? []) visit(required, [...from, name]);
    ordered.add(name);
  };
  for (const name of names) visit(name, []);
  return [...ordered];
}

/** The wanted features and what they require, less the ones to leave out. Refuses to leave out a required one. */
export function choose(wanted: string[], without: string[]): string[] {
  const kept = wanted.filter((name) => !without.includes(name));
  // The web app is not chosen as a feature.
  const all = withRequired(kept).filter((name) => name !== "web");
  const clash = all.find((name) => without.includes(name));
  if (clash) {
    const why = kept.filter((name) => withRequired([name]).includes(clash)).join(" and ");
    throw new Error(`--without ${clash}: ${why} requires it. Leave out both, or neither`);
  }
  return all;
}
