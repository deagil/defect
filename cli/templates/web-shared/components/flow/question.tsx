"use client";

import { Questionnaire as QuestionnairePrimitive } from "@shadcn/react/questionnaire";
import { useEffect, useRef, useState } from "react";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import {
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireInput,
} from "@/components/ui/questionnaire";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { optionsOf, otpLength, ratingMax, resolve, sliderRange, valueOf, withStartingAnswer } from "./steps";
import type { Option, QuestionConfig } from "./types";

type AnswerProps<A extends object> = {
  question: QuestionConfig<A>;
  answers: A;
  onAnswer: (value: unknown) => void;
  /** The answer is complete: someone clicked an option, or typed the last character of a code. */
  onDone: () => void;
  onContinue: () => void;
};

const FIELD = "h-11 px-3.5 text-base sm:min-h-11 md:text-base";

/** The control for one question. A new type of question is a case here, and one in `readAnswer`. */
export function AnswerControl<A extends object>(props: AnswerProps<A>) {
  switch (props.question.type) {
    case "text":
    case "email":
    case "password":
    case "number":
      return <TextAnswer {...props} />;
    case "textarea":
      return <LongTextAnswer {...props} />;
    case "otp":
      return <CodeAnswer {...props} />;
    case "radio":
    case "boolean":
    case "card-checkbox":
      return <ChoiceAnswer {...props} />;
    case "slider":
      return <SliderAnswer {...props} />;
    case "rating":
      return <RatingAnswer {...props} />;
    case "info":
      return <HiddenAnswer value="true" />;
  }
}

/** Tells Questionnaire that a question is answered when the control it sees is not one of its own. */
function HiddenAnswer({ value }: { value: string }) {
  return (
    <QuestionnairePrimitive.Input
      aria-hidden
      autoComplete="off"
      className="sr-only"
      readOnly
      tabIndex={-1}
      value={value}
    />
  );
}

/** Types out each placeholder in turn, until something is typed in the field. */
function useTypedPlaceholder(texts: string[] | undefined, active: boolean): string | undefined {
  const [shown, setShown] = useState({ text: 0, length: 0 });
  const text = texts?.[shown.text % texts.length];
  useEffect(() => {
    if (!text || !active || matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    const whole = shown.length >= text.length;
    const step = () => setShown(whole ? { text: shown.text + 1, length: 0 } : { ...shown, length: shown.length + 1 });
    const timer = setTimeout(step, whole ? 2000 : 50);
    return () => clearTimeout(timer);
  }, [active, shown, text]);
  if (!text) return undefined;
  return shown.length === 0 && shown.text === 0 ? text : text.slice(0, shown.length);
}

const AUTO_COMPLETE: Partial<Record<QuestionConfig<object>["type"], string>> = {
  email: "email",
  password: "current-password",
};

function TextAnswer<A extends object>({ question, answers, onAnswer }: AnswerProps<A>) {
  const value = valueOf(question, answers);
  const { type } = question;
  const typed = useTypedPlaceholder(question.placeholders, value === undefined || value === "");
  return (
    <QuestionnaireInput
      aria-label={resolve(question.title, answers)}
      autoCapitalize={type === "email" ? "none" : undefined}
      autoComplete={question.autoComplete ?? AUTO_COMPLETE[type] ?? "off"}
      className={FIELD}
      inputMode={type === "number" ? "decimal" : undefined}
      onChange={(event) => {
        const text = event.target.value;
        if (type !== "number") onAnswer(text);
        else onAnswer(text === "" ? undefined : Number(text));
      }}
      placeholder={typed ?? question.placeholder}
      step={type === "number" ? "any" : undefined}
      type={type === "email" || type === "password" || type === "number" ? type : "text"}
      value={typeof value === "number" || typeof value === "string" ? value : ""}
    />
  );
}

function LongTextAnswer<A extends object>({ question, answers, onAnswer }: AnswerProps<A>) {
  const value = valueOf(question, answers);
  return (
    <QuestionnairePrimitive.Input
      aria-label={resolve(question.title, answers)}
      className="min-h-28 px-3.5 text-base md:text-base"
      onChange={(event) => onAnswer(event.target.value)}
      // Enter adds a line here. With Cmd or Ctrl it continues.
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) event.stopPropagation();
      }}
      placeholder={question.placeholder}
      render={<Textarea rows={4} />}
      value={typeof value === "string" ? value : ""}
    />
  );
}

function CodeAnswer<A extends object>({ question, answers, onAnswer, onDone, onContinue }: AnswerProps<A>) {
  const value = valueOf(question, answers);
  const code = typeof value === "string" ? value : "";
  const length = otpLength(question);
  return (
    <div
      // Questionnaire does not know this field, so Enter would submit the form.
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        event.stopPropagation();
        onContinue();
      }}
    >
      <InputOTP
        aria-label={resolve(question.title, answers)}
        maxLength={length}
        onValueChange={(next) => onAnswer(next)}
        onValueCommit={onDone}
        pattern={question.otpProps?.pattern ?? "digits"}
        value={code}
      >
        <InputOTPGroup>
          {Array.from({ length }, (_, index) => (
            <InputOTPSlot className="size-11 text-lg sm:size-12" index={index} key={index} />
          ))}
        </InputOTPGroup>
      </InputOTP>
      <HiddenAnswer value={code} />
    </div>
  );
}

/** Whether an option was clicked. With the arrow keys, someone passes options they do not want. */
function useClicked() {
  const clicked = useRef(false);
  return {
    clicked,
    props: {
      onPointerDown: () => {
        clicked.current = true;
      },
      onKeyDown: () => {
        clicked.current = false;
      },
    },
  };
}

function OptionPicture({ option: { emoji, icon: Icon, imageUrl }, large }: { option: Option; large: boolean }) {
  if (imageUrl) return <img alt="" className="mb-1 aspect-video w-full rounded-lg object-cover" src={imageUrl} />;
  if (Icon) return <Icon className={cn("shrink-0 text-muted-foreground", large ? "mb-1 size-8" : "size-4")} />;
  if (emoji) return <span className={large ? "mb-1 text-3xl" : "text-lg leading-none"}>{emoji}</span>;
  return null;
}

function ChoiceAnswer<A extends object>({ question, answers, onAnswer, onDone }: AnswerProps<A>) {
  const { clicked, props } = useClicked();
  const value = valueOf(question, answers);
  const several = question.type === "card-checkbox" && !question.cardCheckboxProps?.singleSelection;
  const chosen = (Array.isArray(value) ? value : [value]).map(String);
  const cards = question.type === "card-checkbox" || question.variant === "card";

  const choose = (option: string, checked: boolean) => {
    if (several) {
      const others = Array.isArray(value) ? value.filter((each) => each !== option) : [];
      onAnswer(checked ? [...others, option] : others);
      return;
    }
    if (!checked) return;
    onAnswer(question.type === "boolean" ? option === "true" : option);
    if (clicked.current) onDone();
    clicked.current = false;
  };

  return (
    <QuestionnaireChoices className={cards ? "sm:grid-cols-2" : undefined}>
      {optionsOf(question, answers).map((option) => (
        <QuestionnaireChoice
          checked={chosen.includes(option.value)}
          key={option.value}
          onChange={(event) => choose(option.value, event.target.checked)}
          value={option.value}
          {...props}
        >
          <span className={cn("flex", cards ? "flex-col" : "items-center gap-2")}>
            <OptionPicture large={cards} option={option} />
            <span className="font-medium">{option.label}</span>
          </span>
          {option.description && <QuestionnaireChoiceDescription>{option.description}</QuestionnaireChoiceDescription>}
        </QuestionnaireChoice>
      ))}
    </QuestionnaireChoices>
  );
}

function SliderAnswer<A extends object>({ question, answers, onAnswer }: AnswerProps<A>) {
  const { min, max, step } = sliderRange(question);
  const value = Number(valueOf(question, withStartingAnswer(question, answers)));
  const { minLabel, maxLabel } = question.sliderProps ?? {};
  const label = `flow-${question.id}-label`;
  return (
    // The arrow keys move the slider, and not to another question.
    <div className="grid gap-4" onKeyDown={(event) => event.key.startsWith("Arrow") && event.stopPropagation()}>
      <span className="sr-only" id={label}>
        {resolve(question.title, answers)}
      </span>
      <output aria-hidden className="text-center text-3xl font-semibold tabular-nums">
        {value}
      </output>
      <Slider
        aria-labelledby={label}
        max={max}
        min={min}
        onValueChange={(next) => onAnswer(Array.isArray(next) ? next[0] : next)}
        step={step}
        value={[value]}
      />
      <HiddenAnswer value={String(value)} />
      {(minLabel ?? maxLabel) !== undefined && (
        <div className="flex justify-between text-sm text-muted-foreground">
          <span>{minLabel}</span>
          <span>{maxLabel}</span>
        </div>
      )}
    </div>
  );
}

function RatingAnswer<A extends object>({ question, answers, onAnswer, onDone }: AnswerProps<A>) {
  const { clicked, props } = useClicked();
  const [pointedAt, setPointedAt] = useState<number>();
  const value = Number(valueOf(question, answers) ?? 0);
  return (
    <QuestionnaireChoices className="flex gap-1" onMouseLeave={() => setPointedAt(undefined)}>
      {optionsOf(question, answers).map((option) => {
        const stars = Number(option.value);
        return (
          <QuestionnairePrimitive.Choice
            checked={stars === value}
            className={cn(
              "relative cursor-pointer rounded-md p-1 transition-colors has-[input:focus-visible]:ring-3 has-[input:focus-visible]:ring-ring/50",
              stars <= (pointedAt ?? value) ? "text-primary" : "text-muted-foreground/30",
            )}
            key={option.value}
            onChange={(event) => {
              if (!event.target.checked) return;
              onAnswer(stars);
              if (clicked.current) onDone();
              clicked.current = false;
            }}
            onMouseEnter={() => setPointedAt(stars)}
            value={option.value}
            {...props}
          >
            <QuestionnairePrimitive.ChoiceInput className="absolute inset-0 z-10 size-full cursor-pointer opacity-0" />
            <svg aria-hidden className={ratingMax(question) > 7 ? "size-6" : "size-9"} viewBox="0 0 24 24">
              <path
                d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5-5.9-3.1-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"
                fill="currentColor"
              />
            </svg>
            <QuestionnairePrimitive.ChoiceLabel className="sr-only">{option.label}</QuestionnairePrimitive.ChoiceLabel>
          </QuestionnairePrimitive.Choice>
        );
      })}
    </QuestionnaireChoices>
  );
}
