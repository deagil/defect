// Run with: pnpm test:repo
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { asCommand, specIsStale } from "../../cli/src/ask.js";
import { features, withRequired } from "../../cli/src/features/index.js";
import type { Runtime, Web } from "../../cli/src/index.js";
import { COMMAND } from "../../cli/src/place.js";
import { type Choices, commandFor, needsGenerate, presetOf } from "../../site/command.js";
import { data } from "../../site/data.js";

const webs: Web[] = ["tanstack", "next", "none"];
const runtimes: Runtime[] = ["bun", "node"];
const names = features.map((feature) => feature.name).filter((name) => name !== "web");
/** Every set of features that goes together, in the order the page keeps them. */
const sets = Array.from({ length: 2 ** names.length }, (_, bits) =>
  names.filter((_name, index) => Math.floor(bits / 2 ** index) % 2 === 1),
).filter((set) => withRequired(set).length === set.length);

void describe("the page that builds a command", () => {
  void it("writes the command that Defect itself would, for every choice", () => {
    for (const web of webs) {
      for (const runtime of runtimes) {
        for (const multiTenant of [false, true]) {
          for (const set of sets) {
            const look = { ...data.starting, ...(multiTenant ? { font: "lora" as const } : {}) };
            const choices: Choices = {
              name: "shop",
              web,
              runtime,
              tenants: multiTenant ? "many" : "one",
              features: set,
              look,
            };
            const preset = multiTenant && web !== "none" ? { preset: presetOf(look) } : {};
            const options = { name: "shop", dir: "shop", web, runtime, multiTenant, features: set, ...preset };
            assert.equal(commandFor(choices, data).join(" "), asCommand(options).replace(' --dir "shop"', ""));
            assert.equal(needsGenerate(choices, data), specIsStale(options), set.join(","));
          }
        }
      }
    }
  });

  void it("leaves the look out when it is the one every app starts with", () => {
    assert.equal(presetOf(data.starting), data.startingPreset);
    const choices: Choices = {
      name: "a",
      web: "next",
      runtime: "bun",
      tenants: "one",
      features: ["docs", "mcp"],
      look: data.starting,
    };
    assert.equal(commandFor(choices, data).join(" "), `${COMMAND} new --name a --web next --runtime bun`);
  });
});
