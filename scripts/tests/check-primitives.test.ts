// Run with: pnpm test:repo
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { integrationProblems, mask } from "../../checks/scripts/check-primitives.js";

const good = `import Stripe from "stripe";
import { defineIntegration, method } from "../core/ports.js";

export const billing = defineIntegration("billing", {
  charge: method({
    deadline: 5000,
    key: (input: { id: string }) => \`charge:\${input.id}\`,
    run: async (input, { signal }) => {
      const stripe = new Stripe(process.env.STRIPE_KEY ?? "");
      await fetch(\`https://example.com/\${input.id}\`, { signal });
      return stripe.charges.create({ amount: 1 });
    },
  }),
});
`;

void describe("check-primitives", () => {
  void it("accepts fetch and SDK calls inside a method's run", () => {
    assert.deepEqual(integrationProblems("billing.ts", good), []);
  });

  void it("points at defineIntegration when fetch is called elsewhere", () => {
    const bad = `${good}\nexport async function ping() {\n  return fetch("https://example.com");\n}\n`;
    const [problem, ...rest] = integrationProblems("billing.ts", bad);
    assert.equal(rest.length, 0);
    assert.match(problem ?? "", /billing\.ts:17: fetch outside a defineIntegration method/);
    assert.match(problem ?? "", /method\(\{ deadline, key, run \}\)/);
  });

  void it("refuses a vendor SDK used at module level or in a method's key", () => {
    const bad = good
      .replace("import { defineIntegration", 'const client = new Stripe("k");\nimport { defineIntegration')
      .replace("key: (input: { id: string }) =>", "key: (input: { id: string }) => Stripe.name +");
    const problems = integrationProblems("billing.ts", bad);
    assert.equal(problems.length, 2);
    for (const problem of problems) assert.match(problem, /the vendor SDK Stripe outside a defineIntegration method/);
  });

  void it("ignores names in strings, comments and templates", () => {
    const text = '// fetch("x")\nconst a = "fetch(1)";\nconst b = `fetch(${1})`;\n';
    assert.deepEqual(integrationProblems("x.ts", text), []);
    assert.equal(mask("a /* b */ 'c'").length, "a /* b */ 'c'".length);
    // An emoji is two UTF-16 units; masking must not move the code after it.
    assert.deepEqual(integrationProblems("x.ts", 'const e = "🎉";\nfetch("y");\n'), [
      "x.ts:2: fetch outside a defineIntegration method. Call it inside `run` of `method({ deadline, key, run })`, so the call gets a deadline and an idempotency key.",
    ]);
  });
});
