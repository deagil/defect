import type { ComponentType, ReactNode } from "react";

export type Option = {
  value: string;
  label: string;
  description?: string;
  emoji?: string;
  icon?: ComponentType<{ className?: string }>;
  imageUrl?: string;
};

/** Zod's schemas fit this, and the web app does not have to have Zod. */
type Schema = {
  safeParse: (
    value: unknown,
  ) => { success: true } | { success: false; error: { issues: readonly { message: string }[] } };
};

/** What can be worked out from the answers so far. */
export type From<A, T> = T | ((answers: A) => T);

/** One step. `A` holds every answer, each under its question's `id`. */
export type QuestionConfig<A extends object> = {
  id: keyof A & string;
  title: From<A, string>;
  description?: From<A, ReactNode>;
  /**
   * What the answer is:
   * - `text`, `textarea`, `email`, `password`, `otp` (a code that was sent), `radio`: a string
   * - `number`, `slider`, `rating`: a number
   * - `boolean`, and `info`, which only shows its text: a boolean
   * - `card-checkbox`: a list of strings, or one string with `singleSelection`
   */
  type:
    | "text"
    | "email"
    | "password"
    | "otp"
    | "number"
    | "textarea"
    | "radio"
    | "boolean"
    | "card-checkbox"
    | "slider"
    | "rating"
    | "info";
  /** Asked only while this is true of the other answers. */
  condition?: (answers: A) => boolean;
  /** Shows Skip. Every other question needs an answer. */
  optional?: boolean;
  /** For `radio` and `card-checkbox`. */
  options?: From<A, Option[]>;
  /** For `radio`: a list, or cards side by side. */
  variant?: "button" | "card";
  placeholder?: string;
  /** Typed out one after another while the field is empty. */
  placeholders?: string[];
  /** For the browser and password managers, such as `new-password`. */
  autoComplete?: string;
  cardCheckboxProps?: { singleSelection?: boolean };
  sliderProps?: { min?: number; max?: number; step?: number; minLabel?: string; maxLabel?: string };
  ratingProps?: { max?: number };
  otpProps?: { length?: number; pattern?: "digits" | "letters" | "alphanumeric" };
  validationSchema?: Schema;
  validationErrorMessage?: string;
  /**
   * Work to do before moving on, such as sending a code or checking one. Return a message to stay here and
   * show it, or answers to add to the others, which `condition` can then use.
   */
  onContinue?: (answers: A) => Promise<string | Partial<A> | void>;
  /** Nobody can come back to this question, because its answer is used up, as a code is. */
  oneWay?: boolean;
  /** Shown under the answer, such as "Send a new code". */
  footer?: (answers: A) => ReactNode;
};

/** Where someone is in a flow, as plain data. */
export type FlowView = {
  question: string;
  title: string;
  type: QuestionConfig<object>["type"];
  options?: { value: string; label: string }[];
  /** A password or a code reads "[redacted]". */
  answer: unknown;
  error?: string;
  optional: boolean;
  canGoBack: boolean;
  /** Work is under way, such as checking a code. */
  busy: boolean;
  step: number;
  of: number;
};

/** Drives a flow from code, the way a person would. Get it with `ref`. */
export type FlowHandle = {
  read: () => FlowView | null;
  /** Answers the question on screen. Throws if the answer does not fit it. */
  answer: (value: unknown) => void;
  /** Whether it moved on. If not, `read().error` says why. */
  next: () => Promise<boolean>;
  skip: () => Promise<boolean>;
  back: () => boolean;
};
