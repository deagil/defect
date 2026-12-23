// Run with: pnpm test:repo
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { asCommand, specIsStale } from "../../cli/src/ask.js";
import { features, withRequired } from "../../cli/src/features/index.js";
import type { Runtime, Web } from "../../cli/src/index.js";
import { packs } from "../../cli/src/packs.js";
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
              webOnly: false,
              runtime,
              tenants: multiTenant ? "many" : "one",
              features: set,
              style: "shadcn",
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

  void it("leaves out what is about the server when there is none, whatever was chosen for it", () => {
    for (const web of ["tanstack", "next"] as const) {
      for (const runtime of runtimes) {
        for (const look of [data.starting, { ...data.starting, font: "lora" as const }]) {
          const choices: Choices = {
            name: "shop",
            web,
            webOnly: true,
            runtime,
            tenants: "many",
            features: names,
            style: "shadcn",
            look,
          };
          const preset = look === data.starting ? {} : { preset: presetOf(look) };
          const options = { name: "shop", dir: "shop", web, webOnly: true, runtime, features: [], ...preset };
          assert.equal(commandFor(choices, data).join(" "), asCommand(options).replace(' --dir "shop"', ""));
          assert.equal(needsGenerate(choices, data), specIsStale(options));
        }
      }
    }
  });

  void it("leaves the look out when it is the one every app starts with", () => {
    assert.equal(presetOf(data.starting), data.startingPreset);
    const choices: Choices = {
      name: "a",
      web: "next",
      webOnly: false,
      runtime: "bun",
      tenants: "one",
      features: ["docs", "mcp"],
      style: "shadcn",
      look: data.starting,
    };
    assert.equal(commandFor(choices, data).join(" "), `${COMMAND} new --name a --web next --runtime bun`);
  });

  void it("does not offer the grey that shadcn's site refuses, as a grey or as a colour", () => {
    assert.ok(data.greys.includes("neutral"));
    assert.ok(![...data.greys, ...Object.keys(data.colours)].includes("gray"));
  });

  void it("names the style pack, and leaves out what was chosen for shadcn's look", () => {
    const choices = {
      name: "shop",
      webOnly: false,
      runtime: "bun",
      tenants: "one",
      features: ["docs", "mcp"],
    } as const;
    const look = { ...data.starting, font: "lora" as const };
    for (const { name: style } of packs.slice(1)) {
      const options = { name: "shop", dir: "apps/shop", runtime: "bun", features: ["docs", "mcp"], style } as const;
      const made = asCommand({ ...options, features: ["docs", "mcp"], web: "next" }).replace(' --dir "apps/shop"', "");
      const all = { ...choices, features: ["docs", "mcp"], style, look };
      assert.equal(commandFor({ ...all, web: "next" }, data).join(" "), made);
      assert.doesNotMatch(commandFor({ ...all, web: "none" }, data).join(" "), /--style|--preset/);
    }
  });
});
