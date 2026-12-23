// Run with: pnpm test:repo
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  placeOf,
  problemWith,
  readAnswer,
  type State,
  viewOf,
  withStartingAnswer,
} from "../templates/web-shared/components/flow/steps.js";
import type { QuestionConfig } from "../templates/web-shared/components/flow/types.js";
import { nextPage } from "../templates/web-shared/lib/next-page.js";

type Answers = { email?: string; way?: string; code?: string; password?: string; level?: number; tools?: string[] };

const email: QuestionConfig<Answers> = { id: "email", type: "email", title: "Email" };
const code: QuestionConfig<Answers> = {
  id: "code",
  type: "otp",
  title: "Code",
  condition: ({ way }) => way === "code",
  oneWay: true,
};
const password: QuestionConfig<Answers> = {
  id: "password",
  type: "password",
  title: ({ email: address = "" }) => `Password for ${address}`,
  condition: ({ way }) => way === "password",
};
const level: QuestionConfig<Answers> = {
  id: "level",
  type: "slider",
  title: "Level",
  sliderProps: { min: 10, max: 20, step: 5 },
};
const tools: QuestionConfig<Answers> = {
  id: "tools",
  type: "card-checkbox",
  title: "Tools",
  optional: true,
  options: [
    { value: "a", label: "Hammer" },
    { value: "b", label: "Saw" },
  ],
};
const questions = [email, code, password, level, tools];
const at = (active?: string): State => ({ active, error: undefined, busy: false });

void describe("where someone is in a flow", () => {
  void it("starts at the first question, and leaves out those whose condition is not met", () => {
    const place = placeOf(questions, {});
    assert.equal(place.current, email);
    assert.deepEqual(place.asked, [email, level, tools]);
  });

  void it("moves to the next question when the one on screen is no longer asked", () => {
    assert.equal(placeOf(questions, { way: "password" }, "code").current, password);
    assert.equal(placeOf([email, code], {}, "code").current, email);
  });

  void it("does not go back to a question that is used up", () => {
    assert.equal(placeOf(questions, { way: "password" }, "level").previous, password);
    assert.equal(placeOf(questions, { way: "code" }, "level").previous, undefined);
    assert.equal(viewOf(questions, { ...at("level"), answers: { way: "code" } }, true)?.canGoBack, false);
  });

  void it("never shows a password or a code", () => {
    const answers = { email: "a@b.c", way: "password", password: "hunter22" };
    const view = viewOf(questions, { ...at("password"), answers }, false);
    assert.equal(view?.title, "Password for a@b.c");
    assert.equal(view?.answer, "[redacted]");
    assert.doesNotMatch(JSON.stringify(view), /hunter22/);
  });
});

void describe("answers", () => {
  void it("are checked before moving on", () => {
    assert.match(problemWith(email, {}) ?? "", /Answer this/);
    assert.match(problemWith(email, { email: "ada" }) ?? "", /email address/);
    assert.equal(problemWith(email, { email: "ada@example.com" }), undefined);
    assert.match(problemWith(code, { code: "123" }) ?? "", /6 characters/);
    assert.equal(problemWith(tools, {}), undefined);
  });

  void it("start in the middle of a slider, on one of its steps", () => {
    assert.equal(withStartingAnswer(level, {}).level, 15);
    assert.equal(withStartingAnswer(level, { level: 20 }).level, 20);
  });

  void it("from code are taken by value or label, and refused if they do not fit", () => {
    assert.deepEqual(readAnswer(tools, {}, ["a", "saw"]), ["a", "b"]);
    assert.throws(() => readAnswer(tools, {}, "Drill"), /The options are: Hammer, Saw/);
    assert.throws(() => readAnswer(level, {}, 21), /from 10 to 20/);
    assert.throws(() => readAnswer(email, {}, 5), /text/);
  });
});

const from = (next: string) => nextPage(`https://app.test/sign-in?next=${encodeURIComponent(next)}`);

void describe("where signing in goes on to", () => {
  void it("is the page asked for", () => {
    assert.equal(from("/invoices?open=1#top"), "https://app.test/invoices?open=1#top");
    assert.equal(nextPage("https://app.test/sign-in"), "https://app.test/");
  });

  for (const next of [
    "//evil.test",
    "/\\evil.test",
    "/\t/evil.test",
    "https://evil.test",
    "javascript:alert(1)",
    "//",
  ]) {
    void it(`is not ${JSON.stringify(next)}`, () => assert.equal(from(next), "https://app.test/"));
  }
  void it("stays on this site when the path looks like another", () => {
    assert.equal(new URL(from("/.//evil.test")).origin, "https://app.test");
    assert.equal(from("/sign-in"), "https://app.test/");
  });
});
