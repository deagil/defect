import { Link, Outlet } from "@tanstack/react-router";
import { MoonIcon, SlidersHorizontalIcon, SunIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/toast";
import { appName } from "@/shell/app";
import { defineCommand, useCommands } from "@/shell/commands";
import { Inspector } from "@/shell/page";
import { theme } from "@/shell/theme";
import { blocksOf } from "./theme-file";
import { Tuner } from "./tuner";
import { reset, tokens, tune, tunedFile, useMode, useTuning } from "./tuning";

const tabClass =
  "flex h-full items-center border-b-2 border-transparent text-muted-foreground hover:text-foreground aria-[current=page]:border-foreground aria-[current=page]:text-foreground";

/** What is around the gallery's pages: its tabs, light and dark, and the panel that tunes the theme. */
export default function Frame() {
  const [tuning, setTuning] = useState(false);
  const { file, changes } = useTuning();
  const mode = useMode();

  useCommands([
    defineCommand({
      name: "gallery.tune",
      title: "Change a value of the theme",
      description:
        "Changes one value of the theme on the gallery's pages, to see how it looks. It is not saved to the app.",
      fields: {
        name: { description: "The value's name", options: () => tokens },
        value: { description: "What it becomes: a CSS colour such as oklch(0.6 0.2 260), or a length in rem" },
        mode: {
          description: "Whose colours. The one shown now if left out",
          options: () => ["light", "dark"],
          optional: true,
        },
      },
      run: ({ name, value, mode: chosen = mode }) => {
        const property = name === "--radius" || name === "--spacing" ? "width" : "color";
        if (!CSS.supports(property, value)) throw new Error(`"${value}" does not fit ${name}`);
        tune(name, value, chosen === "dark" ? "dark" : "light");
      },
    }),
    defineCommand({
      name: "gallery.reset",
      title: "Reset the gallery's theme",
      description: "Puts back every value of the theme as it is in src/styles.css.",
      fields: {},
      run: reset,
    }),
    defineCommand({
      name: "gallery.read",
      title: "Read the tuned theme",
      description: "Gives the whole of src/styles.css as it would be with what has been tuned.",
      fields: {},
      run: tunedFile,
    }),
  ]);

  return (
    <div className="flex min-h-dvh">
      {changes > 0 && <style>{blocksOf(file)}</style>}
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-10 flex h-12 items-center gap-4 border-b bg-background/85 px-4 text-sm backdrop-blur-lg sm:px-6">
          <Link to="/" className="hidden font-medium sm:block">
            {appName}
          </Link>
          <nav aria-label="Gallery" className="flex h-full gap-4">
            <Link to="/dev/gallery" activeOptions={{ exact: true }} className={tabClass}>
              Overview
            </Link>
            <Link to="/dev/gallery/components" className={tabClass}>
              Components
            </Link>
          </nav>
          <div className="ml-auto flex gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label={mode === "dark" ? "Switch to light" : "Switch to dark"}
              onClick={() => theme.set(mode === "dark" ? "light" : "dark")}
            >
              {mode === "dark" ? <SunIcon /> : <MoonIcon />}
            </Button>
            <Button variant="outline" aria-pressed={tuning} onClick={() => setTuning(!tuning)}>
              <SlidersHorizontalIcon data-icon="inline-start" />
              {changes === 0 ? "Tune" : `Tune (${changes})`}
            </Button>
          </div>
        </header>
        <main className="@container p-4 sm:p-6">
          <Outlet />
        </main>
      </div>
      <Inspector open={tuning} onClose={() => setTuning(false)} title="Tune the theme">
        <Tuner />
      </Inspector>
      <Toaster />
    </div>
  );
}
