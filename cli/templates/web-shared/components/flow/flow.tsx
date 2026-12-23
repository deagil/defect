"use client";

// Adapted from onboarding-kit (https://github.com/addisonk/onboarding-kit), under the licence beside this
// file. The questions are written as they are there.
import { Questionnaire as QuestionnairePrimitive } from "@shadcn/react/questionnaire";
import {
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import {
  Questionnaire,
  QuestionnaireDescription,
  QuestionnaireError,
  QuestionnaireItem,
  QuestionnaireTitle,
} from "@/components/ui/questionnaire";
import { cn } from "@/lib/utils";
import { FlowForAgents } from "./agent";
import { AnswerControl } from "./question";
import { optionsOf, placeOf, problemWith, readAnswer, resolve, type State, viewOf, withStartingAnswer } from "./steps";
import type { FlowHandle, QuestionConfig } from "./types";

export type { FlowHandle, QuestionConfig } from "./types";

export type FlowProps<A extends object> = {
  /** Names the flow for screen readers and agents, such as "Sign in". */
  label: string;
  questions: QuestionConfig<A>[];
  /** The answers so far. Every change goes through `onAttributeChange`. */
  attributes: A;
  onAttributeChange: (answers: A) => void;
  /** Called with every answer after the last question. Return a message to stay there and show it. */
  onComplete: (answers: A) => Promise<string | void> | void;
  ref?: Ref<FlowHandle>;
  /** Fills the page, or sits inside something else, such as a dialog. */
  layout?: "page" | "inline";
  /** The question to open first, for someone coming back to a draft. */
  defaultQuestionId?: keyof A & string;
  /** Focuses the first field, for a page that is only this flow. */
  autoFocus?: boolean;
  /** Chooses options with A, B, C or 1, 2, 3. */
  shortcuts?: "letters" | "numbers";
  showProgress?: boolean;
  continueLabel?: string;
  /** Shows Back on the first question. */
  onBackFromFirstQuestion?: () => void;
  logo?: ReactNode;
  /** Beside the questions on a wide screen, with `layout="page"`. */
  rightContent?: ReactNode;
  rightImage?: string;
  className?: string;
};

/** Long enough to see what was chosen before the next question comes. */
const ADVANCE_AFTER_MS = 400;

const TEXT_FIELD = "fieldset[data-active] :is(input:not([type=radio], [type=checkbox], [aria-hidden]), textarea)";

/** Asks questions one at a time, for anything done in steps. "Stepped flows" in docs/SPEC.md has an example. */
export function Flow<A extends object>({
  label,
  questions,
  attributes,
  onAttributeChange,
  onComplete,
  ref,
  layout = "page",
  defaultQuestionId,
  autoFocus = false,
  shortcuts,
  showProgress = false,
  continueLabel = "Continue",
  onBackFromFirstQuestion,
  logo,
  rightContent,
  rightImage,
  className,
}: FlowProps<A>) {
  const [state, setState] = useState<State>({ active: defaultQuestionId, error: undefined, busy: false });
  const form = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Code can answer and continue before React draws again, so the steps below read from here.
  const now = useRef({ ...state, answers: attributes });
  useEffect(() => {
    now.current.answers = attributes;
  }, [attributes]);
  const update = (changes: Partial<State>) => {
    Object.assign(now.current, changes);
    setState((before) => ({ ...before, ...changes }));
  };
  const save = (answers: A) => {
    now.current.answers = answers;
    onAttributeChange(answers);
  };

  const canLeave = onBackFromFirstQuestion !== undefined;
  const { asked, current, index } = placeOf(questions, attributes, state.active);
  const id = current?.id;
  const view = viewOf(questions, { ...state, answers: attributes }, canLeave);
  const here = () => placeOf(questions, now.current.answers, now.current.active);

  const answer = (value: unknown) => {
    const question = here().current;
    if (!question) return;
    clearTimeout(timer.current);
    update({ error: undefined });
    save({ ...now.current.answers, [question.id]: value });
  };

  const refuse = (question: QuestionConfig<A>, message: string) => {
    // A refused code is of no more use, so the next one can be typed at once.
    if (question.type === "otp") save({ ...now.current.answers, [question.id]: "" });
    update({ error: { id: question.id, message } });
    form.current?.querySelector<HTMLElement>(TEXT_FIELD)?.focus();
    return false;
  };

  /** Finishes this question and shows the next one. The only way forward, whoever asks for it. */
  const next = async (skipping = false): Promise<boolean> => {
    clearTimeout(timer.current);
    const { current: question } = here();
    if (!question || now.current.busy) return false;
    if (skipping && !question.optional) return refuse(question, "This question cannot be skipped.");
    let answers = skipping
      ? { ...now.current.answers, [question.id]: undefined }
      : withStartingAnswer(question, now.current.answers);
    const problem = problemWith(question, answers);
    if (problem) return refuse(question, problem);

    update({ busy: true });
    try {
      const outcome = skipping ? undefined : await question.onContinue?.(answers);
      if (typeof outcome === "string") return refuse(question, outcome);
      answers = { ...answers, ...outcome };
      save(answers);
      const following = questions
        .slice(questions.indexOf(question) + 1)
        .find((each) => each.condition?.(answers) ?? true);
      if (following) {
        update({ active: following.id, error: undefined });
        return true;
      }
      const refused = await onComplete(answers);
      return typeof refused === "string" ? refuse(question, refused) : true;
    } catch (failure) {
      console.error(failure);
      return refuse(question, "Something went wrong. Try again.");
    } finally {
      update({ busy: false });
    }
  };

  const back = () => {
    const { previous: before, index: at } = here();
    clearTimeout(timer.current);
    if (now.current.busy) return false;
    if (before) update({ active: before.id, error: undefined });
    else if (at === 0 && onBackFromFirstQuestion) onBackFromFirstQuestion();
    else return false;
    return true;
  };

  // The handle stays the same, and always takes the steps of the last drawing.
  const answerFromCode = (value: unknown) => {
    const question = here().current;
    if (question) answer(readAnswer(question, now.current.answers, value));
  };
  const steps: FlowHandle = {
    read: () => viewOf(questions, now.current, canLeave),
    answer: answerFromCode,
    next: () => next(),
    skip: () => next(true),
    back,
  };
  const latest = useRef(steps);
  useEffect(() => {
    latest.current = steps;
  });
  const [handle] = useState<FlowHandle>(() => ({
    read: () => latest.current.read(),
    answer: (value) => latest.current.answer(value),
    next: () => latest.current.next(),
    skip: () => latest.current.skip(),
    back: () => latest.current.back(),
  }));
  useImperativeHandle(ref, () => handle, [handle]);

  useEffect(() => () => clearTimeout(timer.current), []);
  const continueSoon = useCallback((delay: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void latest.current.next(), delay);
  }, []);

  // Questionnaire focuses the question. If it has a field to type in, that is where the person is going.
  const opened = useRef(autoFocus ? undefined : id);
  useEffect(() => {
    if (opened.current === id) return;
    opened.current = id;
    form.current?.querySelector<HTMLElement>(TEXT_FIELD)?.focus();
  }, [id]);

  const items = useMemo(
    () =>
      questions.map((question) => ({
        name: question.id,
        required: !question.optional,
        disabled: !asked.includes(question),
        choices: optionsOf(question, attributes).map(({ value }) => ({ value })),
      })),
    [asked, attributes, questions],
  );

  if (!current || !view) return null;
  const page = layout === "page";
  const side =
    rightContent ?? (rightImage && <img alt="" className="size-full rounded-2xl object-cover" src={rightImage} />);

  return (
    <FlowForAgents
      aria-label={label}
      className={cn("flex w-full", page && "min-h-dvh bg-background", className)}
      handle={handle}
      view={view}
    >
      <Questionnaire
        className={cn("mx-auto gap-0", page && "px-6 py-6 md:px-12", page && side && "md:w-1/2")}
        item={id}
        items={items}
        // From the keyboard. The buttons below take the same steps.
        onItemChange={(to) => {
          const forward = asked.findIndex((question) => question.id === to) > index;
          if (forward) void next();
          else back();
        }}
        // Before Questionnaire's own check, which would go back to a question that was skipped.
        onSubmitCapture={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void next();
        }}
        ref={form}
        shortcuts={shortcuts}
      >
        <div className={cn("mx-auto flex w-full flex-1 flex-col", page && "max-w-md")}>
          {(logo !== undefined || showProgress) && (
            <div className="grid gap-4 pb-6">
              {logo}
              {showProgress && (
                <QuestionnairePrimitive.Progress className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
                    style={{ width: `${(view.step / view.of) * 100}%` }}
                  />
                </QuestionnairePrimitive.Progress>
              )}
            </div>
          )}

          <div className={cn("flex flex-col", page && "flex-1 md:flex-none md:my-auto")}>
            {questions.map((question) => {
              const footer = question.footer?.(attributes);
              const description = resolve(question.description, attributes);
              return (
                <QuestionnaireItem
                  className="gap-0 pb-1 data-active:animate-in data-active:duration-300 data-active:fade-in-0 data-active:slide-in-from-bottom-2 motion-reduce:data-active:animate-none"
                  disabled={!asked.includes(question)}
                  invalid={state.error?.id === question.id}
                  key={question.id}
                  multiple={question.type === "card-checkbox" && !question.cardCheckboxProps?.singleSelection}
                  name={question.id}
                  required={!question.optional}
                >
                  <QuestionnaireTitle
                    className={cn("tracking-tight", page ? "text-2xl md:text-3xl" : "text-lg", !description && "mb-6")}
                  >
                    {resolve(question.title, attributes)}
                  </QuestionnaireTitle>
                  {description && (
                    <QuestionnaireDescription className="mt-2 mb-6 text-base">{description}</QuestionnaireDescription>
                  )}
                  <AnswerControl
                    answers={attributes}
                    onAnswer={answer}
                    onContinue={() => void next()}
                    onDone={() => continueSoon(question.type === "otp" ? 0 : ADVANCE_AFTER_MS)}
                    question={question}
                  />
                  <QuestionnaireError className="mt-3">
                    {state.error?.id === question.id ? state.error.message : undefined}
                  </QuestionnaireError>
                  {footer && (
                    <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm text-muted-foreground">{footer}</div>
                  )}
                </QuestionnaireItem>
              );
            })}
            <div
              className={cn(
                "flex items-center gap-3 pt-7",
                page && "sticky bottom-0 mt-auto bg-background pb-2 md:static md:mt-0 md:pb-0",
              )}
            >
              {view.canGoBack && (
                <Button className="h-11 px-5" onClick={back} type="button" variant="outline">
                  Back
                </Button>
              )}
              {view.optional && (
                <Button className="ms-auto h-11 px-5" onClick={() => void next(true)} type="button" variant="ghost">
                  Skip
                </Button>
              )}
              <Button
                aria-busy={state.busy}
                aria-disabled={state.busy}
                className={cn("h-11 flex-1 px-6 aria-disabled:opacity-50 md:flex-none", !view.optional && "md:ms-auto")}
                type="submit"
              >
                {continueLabel}
              </Button>
            </div>
          </div>
        </div>
      </Questionnaire>
      {page && side && <div className="sticky top-0 hidden h-dvh w-1/2 p-4 md:block">{side}</div>}
    </FlowForAgents>
  );
}
