import { CopyIcon, RotateCcwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { toast } from "@/components/ui/toast";
import { runCommand } from "@/shell/commands";
import { toHex, toOklch } from "./colour";
import { SPACING, tokens, tune, tunedFile, type Tuning, useMode, useTuning } from "./tuning";

const RADIUS = "--radius";
const colours = tokens.filter((name) => name !== RADIUS && name !== SPACING);
const groups = [
  {
    title: "Colours",
    names: colours.filter((name) => !name.startsWith("--chart-") && !name.startsWith("--sidebar")),
  },
  { title: "Charts", names: colours.filter((name) => name.startsWith("--chart-")) },
  { title: "Sidebar", names: colours.filter((name) => name.startsWith("--sidebar")) },
];

async function copyFile(): Promise<void> {
  await navigator.clipboard.writeText(tunedFile());
  toast.success("Copied the theme", { description: "Paste it over all of src/styles.css." });
}

/** The theme's values, to change and see at once. Nothing is saved to the app: the result is copied. */
export function Tuner() {
  const tuning = useTuning();
  const mode = useMode();
  const { changes } = tuning;
  return (
    <div className="grid gap-6 text-sm">
      <div className="grid gap-2">
        <p className="text-muted-foreground">
          {changes === 0 ? "As in src/styles.css." : `${changes} changed. Only the gallery shows it, in this browser.`}
        </p>
        <div className="flex gap-2">
          <Button size="sm" disabled={changes === 0} onClick={() => void copyFile()}>
            <CopyIcon data-icon="inline-start" />
            Copy styles.css
          </Button>
          <Button size="sm" variant="outline" disabled={changes === 0} onClick={() => void runCommand("gallery.reset")}>
            <RotateCcwIcon data-icon="inline-start" />
            Reset
          </Button>
        </div>
      </div>
      <Length name={RADIUS} label="Corners" max={1.5} step={0.025} tuning={tuning} />
      <Length name={SPACING} label="Spacing" min={0.2} max={0.32} step={0.005} tuning={tuning} />
      {groups.map(({ title, names }) => (
        <section key={title} className="grid gap-2">
          <h3 className="font-medium">
            {title} <span className="font-normal text-muted-foreground">in {mode} mode</span>
          </h3>
          {names.map((name) => (
            <Value key={name} name={name} tuning={tuning} />
          ))}
        </section>
      ))}
    </div>
  );
}

type LengthProps = { name: string; label: string; min?: number; max: number; step: number; tuning: Tuning };

function Length({ name, label, min = 0, max, step, tuning }: LengthProps) {
  const mode = useMode();
  const value = Number.parseFloat(tuning.valueOf(name, mode)) || 0;
  return (
    <div className="grid gap-3">
      <div className="flex justify-between">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground tabular-nums">{value}rem</span>
      </div>
      <Slider
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={[value]}
        onValueChange={(next) => tune(name, `${Number([next].flat()[0]?.toFixed(3))}rem`, mode)}
      />
    </div>
  );
}

function Value({ name, tuning }: { name: string; tuning: Tuning }) {
  const mode = useMode();
  const value = tuning.valueOf(name, mode);
  const label = name.slice(2);
  return (
    <div className="grid grid-cols-[1.75rem_1fr] items-center gap-x-2">
      {CSS.supports("color", value) ? (
        <input
          type="color"
          aria-label={`Pick ${label}`}
          value={toHex(value)}
          onChange={(event) => tune(name, toOklch(event.target.value, value), mode)}
          className="size-7 cursor-pointer appearance-none overflow-hidden rounded-full border bg-transparent p-0 [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0"
        />
      ) : (
        <span />
      )}
      <label className="grid min-w-0 grid-cols-2 items-center gap-2">
        <span className="truncate text-xs" title={label}>
          {label}
          {tuning.isChanged(name, mode) && <span className="text-muted-foreground"> · changed</span>}
        </span>
        {/* Typed values count once they are finished, so that a half-written colour is never applied. */}
        <Input
          key={value}
          defaultValue={value}
          spellCheck={false}
          className="h-7 px-2 font-mono text-xs md:text-xs"
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          onBlur={(event) => {
            const typed = event.target.value.trim();
            if (typed === value) return;
            const wrong = CSS.supports("color", value) ? !CSS.supports("color", typed) : /[;{}]|^$/.test(typed);
            if (wrong) event.target.value = value;
            else tune(name, typed, mode);
          }}
        />
      </label>
    </div>
  );
}
