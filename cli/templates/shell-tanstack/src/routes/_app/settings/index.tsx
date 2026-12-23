import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { navigation } from "@/shell/app";
import { runCommand } from "@/shell/commands";
import { Section } from "@/shell/form";
import { Page } from "@/shell/page";
import { type Theme, theme, themes } from "@/shell/theme";

export const Route = createFileRoute("/_app/settings/")({ component: Settings });

const names: Record<Theme, string> = { system: "As this device", light: "Light", dark: "Dark" };
const below = navigation.find((place) => place.to === "/settings")?.children ?? [];

function Settings() {
  const chosen = theme.use();
  return (
    <Page>
      <Section title="Appearance" description="Kept in this browser.">
        <div role="group" aria-label="Theme" className="flex flex-wrap gap-2">
          {themes.map((each) => (
            <Button
              key={each}
              variant={each === chosen ? "default" : "outline"}
              aria-pressed={each === chosen}
              onClick={() => void runCommand("ui.theme", { theme: each })}
            >
              {names[each]}
            </Button>
          ))}
        </div>
      </Section>
      <Section title="More settings">
        <ul className="divide-y rounded-xl border">
          {below.map(({ to, label }) => (
            <li key={to}>
              <Link to={to} className="flex h-11 items-center justify-between px-4 text-sm hover:bg-muted/50">
                {label}
                <ChevronRightIcon className="size-4 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      </Section>
    </Page>
  );
}
