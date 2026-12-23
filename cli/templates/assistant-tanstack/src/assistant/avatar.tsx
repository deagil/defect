import { LoaderCircleIcon, SparklesIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** What the assistant is doing. To give it another face, change this file. All it is given is the mood. */
export type Mood = "idle" | "thinking" | "working" | "asking";

const moods: Record<Mood, string> = {
  idle: "bg-primary text-primary-foreground",
  thinking: "animate-pulse bg-primary text-primary-foreground",
  working: "bg-primary text-primary-foreground",
  asking: "bg-primary text-primary-foreground ring-3 ring-ring/50",
};

/** The assistant's face, which also tells what it is doing. What it says beside it is for screen readers. */
export function Avatar({ mood = "idle", className, ...props }: ComponentProps<"span"> & { mood?: Mood }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-full [&_svg]:size-[58%]",
        moods[mood],
        className,
      )}
      {...props}
    >
      {mood === "working" ? <LoaderCircleIcon className="animate-spin" /> : <SparklesIcon />}
    </span>
  );
}
