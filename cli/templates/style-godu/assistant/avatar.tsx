import type { ComponentProps, CSSProperties } from "react";
import { cn } from "@/lib/utils";

/** What the assistant is doing. To give it another face, change this file. All it is given is the mood. */
export type Mood = "idle" | "thinking" | "working" | "asking";

const ACROSS = 9;
const MIDDLE = (ACROSS - 1) / 2;
const REACH = MIDDLE + 0.3;

type Dot = { x: number; y: number; size: number; fromMiddle: number };

/** The dots of a ball: large in the middle, and smaller to the edge. */
const dots: Dot[] = Array.from({ length: ACROSS * ACROSS }, (_, index) => {
  const [x, y] = [index % ACROSS, Math.floor(index / ACROSS)];
  const fromMiddle = Math.hypot(x - MIDDLE, y - MIDDLE);
  return { x, y, fromMiddle, size: 0.46 - 0.26 * (fromMiddle / REACH) };
}).filter(({ fromMiddle }) => fromMiddle <= REACH);

/** Every mood is the same wave through the dots, in another direction and at another speed. */
const waves: Record<Mood, { seconds: number; starts: (dot: Dot) => number }> = {
  idle: { seconds: 5, starts: () => 0 },
  thinking: { seconds: 1.6, starts: ({ fromMiddle }) => fromMiddle / REACH },
  working: { seconds: 1.1, starts: ({ x, y }) => (x + y) / (2 * ACROSS) },
  asking: { seconds: 2.4, starts: ({ y }) => y / ACROSS / 2 },
};

const wave = `
@keyframes assistant-wave { 0%, 100% { opacity: 1 } 50% { opacity: 0.25 } }
[data-slot="assistant-orb"] circle { animation: assistant-wave var(--wave) ease-in-out infinite }
@media (prefers-reduced-motion: reduce) { [data-slot="assistant-orb"] circle { animation: none } }
`;

/** The assistant's face, which also tells what it is doing. What it says beside it is for screen readers. */
export function Avatar({ mood = "idle", className, ...props }: ComponentProps<"span"> & { mood?: Mood }) {
  const { seconds, starts } = waves[mood];
  const style: CSSProperties & Record<"--wave", string> = { "--wave": `${seconds}s` };
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-full",
        mood === "asking" && "ring-3 ring-ring/50",
        className,
      )}
      {...props}
    >
      <style href="assistant-orb" precedence="medium">
        {wave}
      </style>
      <svg data-slot="assistant-orb" viewBox={`-0.5 -0.5 ${ACROSS} ${ACROSS}`} style={style} className="size-full!">
        {dots.map((dot) => (
          <circle
            key={`${dot.x}-${dot.y}`}
            cx={dot.x}
            cy={dot.y}
            r={dot.size}
            fill="currentColor"
            style={{ animationDelay: `${((starts(dot) - 1) * seconds).toFixed(2)}s` }}
          />
        ))}
      </svg>
    </span>
  );
}
