import { useState } from "react";
import { Flow, type QuestionConfig } from "@/components/flow/flow";
import { toast } from "@/components/ui/toast";

export const about = "One question of a stepped flow. Do not use its parts in a page: give questions to Flow, as here.";

type Answers = { name?: string; plan?: string; topics?: string[]; budget?: number };

const questions: QuestionConfig<Answers>[] = [
  { id: "name", type: "text", title: "What should we call you?", placeholder: "Ada" },
  {
    id: "plan",
    type: "radio",
    title: "Who is it for?",
    description: "You can change this later.",
    options: [
      { value: "me", label: "Only me" },
      { value: "team", label: "My team", description: "Up to twenty people" },
    ],
  },
  {
    id: "topics",
    type: "card-checkbox",
    title: "What will you use it for?",
    optional: true,
    options: [
      { value: "planning", label: "Planning" },
      { value: "reports", label: "Reports" },
    ],
  },
  { id: "budget", type: "slider", title: "How much do you spend a month?", sliderProps: { min: 0, max: 500 } },
];

export function Default() {
  const [answers, setAnswers] = useState<Answers>({});
  return (
    <Flow
      label="Example"
      layout="inline"
      questions={questions}
      attributes={answers}
      onAttributeChange={setAnswers}
      onComplete={() => void toast.success("That was the last question")}
      showProgress
      className="max-w-md"
    />
  );
}
