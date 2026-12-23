import type { FlowView, From, Option, QuestionConfig } from "./types";

// What a flow does that has nothing to do with how it looks.

export type State = {
  /** The question on screen, or none before the first. */
  active: string | undefined;
  error: { id: string; message: string } | undefined;
  /** Work is under way before moving on. */
  busy: boolean;
};

const isWorkedOut = <A extends object, T>(value: From<A, T>): value is (answers: A) => T => typeof value === "function";

export const resolve = <A extends object, T>(value: From<A, T>, answers: A): T =>
  isWorkedOut(value) ? value(answers) : value;

export function valueOf<A extends object>(question: QuestionConfig<A>, answers: A): unknown {
  return answers[question.id];
}

export const ratingMax = <A extends object>(question: QuestionConfig<A>) => question.ratingProps?.max ?? 5;

export const sliderRange = <A extends object>(question: QuestionConfig<A>) => ({
  min: question.sliderProps?.min ?? 0,
  max: question.sliderProps?.max ?? 10,
  step: question.sliderProps?.step ?? 1,
});

export const otpLength = <A extends object>(question: QuestionConfig<A>) => question.otpProps?.length ?? 6;

/** The choices of a question that has a fixed set of them. */
export function optionsOf<A extends object>(question: QuestionConfig<A>, answers: A): Option[] {
  switch (question.type) {
    case "boolean":
      return [
        { value: "true", label: "Yes" },
        { value: "false", label: "No" },
      ];
    case "rating": {
      const max = ratingMax(question);
      return Array.from({ length: max }, (_, index) => ({ value: `${index + 1}`, label: `${index + 1} of ${max}` }));
    }
    case "radio":
    case "card-checkbox":
      return resolve(question.options ?? [], answers);
    default:
      return [];
  }
}

export type Place<A extends object> = {
  /** The questions being asked, given the answers. */
  asked: QuestionConfig<A>[];
  current: QuestionConfig<A> | undefined;
  /** Of `current`, among `asked`. */
  index: number;
  previous: QuestionConfig<A> | undefined;
};

/** Where someone is. If the question they were on is no longer asked, that is the one after it. */
export function placeOf<A extends object>(questions: QuestionConfig<A>[], answers: A, active?: string): Place<A> {
  const isAsked = (question: QuestionConfig<A>) => question.condition?.(answers) ?? true;
  const asked = questions.filter(isAsked);
  const from = Math.max(
    0,
    questions.findIndex((question) => question.id === active),
  );
  const current = questions.slice(from).find(isAsked) ?? asked.at(-1);
  const index = current ? asked.indexOf(current) : -1;
  const previous = index > 0 ? asked[index - 1] : undefined;
  return { asked, current, index, previous: previous?.oneWay ? undefined : previous };
}

/** The answer, with what a question has before anyone touches it. */
export function withStartingAnswer<A extends object>(question: QuestionConfig<A>, answers: A): A {
  if (valueOf(question, answers) !== undefined) return answers;
  if (question.type === "info") return { ...answers, [question.id]: true };
  if (question.type !== "slider") return answers;
  const { min, max, step } = sliderRange(question);
  return { ...answers, [question.id]: min + Math.round((max - min) / 2 / step) * step };
}

const isEmpty = (value: unknown) =>
  value === undefined ||
  value === null ||
  (typeof value === "string" && value.trim() === "") ||
  (Array.isArray(value) && value.length === 0);

/** Why someone cannot move on with this answer, if they cannot. */
export function problemWith<A extends object>(question: QuestionConfig<A>, answers: A): string | undefined {
  const value = valueOf(question, answers);
  if (isEmpty(value)) return question.optional ? undefined : "Answer this question to continue.";
  if (question.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value).trim())) {
    return question.validationErrorMessage ?? "Enter an email address, such as ada@example.com.";
  }
  const length = otpLength(question);
  if (question.type === "otp" && String(value).length !== length) return `The code has ${length} characters.`;
  const checked = question.validationSchema?.safeParse(value);
  if (!checked || checked.success) return undefined;
  return question.validationErrorMessage ?? checked.error.issues[0]?.message ?? "Check this answer.";
}

/** What someone sees now, for code and agents. `canLeave`: Back works on the first question too. */
export function viewOf<A extends object>(
  questions: QuestionConfig<A>[],
  { answers, active, error, busy }: State & { answers: A },
  canLeave: boolean,
): FlowView | null {
  const { asked, current, index, previous } = placeOf(questions, answers, active);
  if (!current) return null;
  const value = valueOf(current, withStartingAnswer(current, answers));
  const secret = current.type === "password" || current.type === "otp";
  const options = optionsOf(current, answers).map((option) => ({ value: option.value, label: option.label }));
  return {
    question: current.id,
    title: resolve(current.title, answers),
    type: current.type,
    ...(options.length > 0 ? { options } : {}),
    answer: secret && value ? "[redacted]" : value,
    ...(error?.id === current.id ? { error: error.message } : {}),
    optional: current.optional ?? false,
    canGoBack: previous !== undefined || (index === 0 && canLeave),
    busy,
    step: index + 1,
    of: asked.length,
  };
}

const listed = (options: Option[]) => options.map((option) => option.label).join(", ");

function choose(options: Option[], value: unknown): string {
  const text = String(value).trim().toLowerCase();
  const found =
    options.find((option) => option.value === String(value)) ??
    options.find((option) => option.label.toLowerCase() === text);
  if (!found) throw new Error(`No option "${String(value)}". The options are: ${listed(options)}.`);
  return found.value;
}

/** An answer given by code, as the type of its question has it. Throws if it does not fit. */
export function readAnswer<A extends object>(question: QuestionConfig<A>, answers: A, value: unknown): unknown {
  const options = optionsOf(question, answers);
  switch (question.type) {
    case "info":
      throw new Error("There is nothing to answer here. Continue instead.");
    case "boolean":
      return choose(options, value) === "true";
    case "rating":
      return Number(choose(options, value));
    case "radio":
      return choose(options, value);
    case "card-checkbox": {
      const values = Array.isArray(value) ? value : [value];
      const chosen = values.map((each) => choose(options, each));
      if (!question.cardCheckboxProps?.singleSelection) return chosen;
      if (chosen.length !== 1) throw new Error("Choose one option.");
      return chosen[0];
    }
    case "number":
    case "slider": {
      const number = typeof value === "string" && value.trim() === "" ? Number.NaN : Number(value);
      if (!Number.isFinite(number)) throw new Error("The answer is a number.");
      const { min, max } = sliderRange(question);
      if (question.type === "slider" && (number < min || number > max)) {
        throw new Error(`The answer is a number from ${min} to ${max}.`);
      }
      return number;
    }
    default:
      if (typeof value !== "string") throw new Error("The answer is text.");
      return value;
  }
}
