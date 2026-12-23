import { Link, Outlet, useLocation } from "@tanstack/react-router";
import { MoonIcon, SlidersHorizontalIcon, SmartphoneIcon, SunIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/toast";
import { appName } from "@/shell/app";
import { defineCommand, useCommands } from "@/shell/commands";
import { Inspector } from "@/shell/page";
import { theme } from "@/shell/theme";
import { assistantParts } from "./installed";
import { blocksOf } from "./theme-file";
import { Tuner } from "./tuner";
import { reset, tokens, tune, tunedFile, useMode, useTuning } from "./tuning";

const tabClass =
  "flex h-full items-center border-b-2 border-transparent text-muted-foreground hover:text-foreground aria-[current=page]:border-foreground aria-[current=page]:text-foreground";

/** The phone beside the page is this same page in a frame, so that it has a phone's width for media queries too. */
const inPhone = window.self !== window.top;

/** What is around the gallery's pages: its tabs, light and dark, and the panel that tunes the theme. */
export default function Frame() {
  const [tuning, setTuning] = useState(false);
  const [phone, setPhone] = useState(false);
  const { pathname } = useLocation();
  const { file, changes } = useTuning();
  const mode = useMode();

  useCommands([
    defineCommand({
      name: "gallery.tune",
      title: "Change a value of the theme",
      label: { running: "Tuning the theme", done: "Tuned the theme" },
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
      label: { running: "Resetting the theme", done: "Reset the theme" },
      description: "Puts back every value of the theme as it is in src/styles.css.",
      fields: {},
      run: reset,
    }),
    defineCommand({
      name: "gallery.read",
      title: "Read the tuned theme",
      label: { running: "Reading the theme", done: "Read the theme" },
      description: "Gives the whole of src/styles.css as it would be with what has been tuned.",
      fields: {},
      run: tunedFile,
    }),
  ]);

  const tuned = changes > 0 && <style>{blocksOf(file)}</style>;
  if (inPhone) {
    return (
      <main className="@container p-4">
        {tuned}
        <Outlet />
        <Toaster />
      </main>
    );
  }
  return (
    <div className="flex min-h-dvh">
      {tuned}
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
            {assistantParts.length > 0 && (
              <Link to="/dev/gallery/assistant" className={tabClass}>
                Assistant
              </Link>
            )}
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
            <Button
              variant="outline"
              className="hidden lg:inline-flex"
              aria-pressed={phone}
              onClick={() => setPhone(!phone)}
            >
              <SmartphoneIcon data-icon="inline-start" />
              {phone ? "Hide the phone" : "Phone"}
            </Button>
            <Button variant="outline" aria-pressed={tuning} onClick={() => setTuning(!tuning)}>
              <SlidersHorizontalIcon data-icon="inline-start" />
              {changes === 0 ? "Tune" : `Tune (${changes})`}
            </Button>
          </div>
        </header>
        <div className="flex">
          <main className="@container min-w-0 flex-1 p-4 sm:p-6">
            <Outlet />
          </main>
          {phone && (
            <div className="sticky top-12 hidden h-[calc(100dvh-3rem)] shrink-0 items-center p-6 pl-0 lg:flex">
              <iframe
                key={pathname}
                title="This page on a phone"
                src={pathname}
                className="h-full max-h-[844px] w-[390px] rounded-4xl border-4 border-foreground/80 bg-background"
              />
            </div>
          )}
        </div>
      </div>
      <Inspector open={tuning} onClose={() => setTuning(false)} title="Tune the theme">
        <Tuner />
      </Inspector>
      <Toaster />
    </div>
  );
}
